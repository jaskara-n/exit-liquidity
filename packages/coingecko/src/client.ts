/**
 * CoinGecko API client for server processes (API and worker).
 *
 * The API key is sent in a request header, never in the URL, so it cannot leak
 * through logged URLs or error messages.
 */
import {
  mapPool,
  mapToken,
  mapTokenInfo,
  mapTrade,
  toNumber,
  type Candle,
  type Coin,
  type CoinSearchResult,
  type JsonApiResource,
  type Pool,
  type RawPoolAttributes,
  type RawTokenAttributes,
  type RawTokenInfoAttributes,
  type RawTradeAttributes,
  type TokenInfo,
  type TokenMarket,
  type TopHolder,
  type TopTrader,
  type Trade,
} from "./onchain.ts";
import {
  mapWalletPnl,
  mapWalletTrade,
  type RawWalletPnlAttributes,
  type RawWalletTradeAttributes,
  type WalletPnl,
  type WalletTrade,
} from "./wallet.ts";

export type CoinGeckoPlan = "pro" | "demo";

export interface CoinGeckoClientOptions {
  apiKey: string;
  plan: CoinGeckoPlan;
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
  /** Called with the path of every request, for call counting. */
  onRequest?: (path: string) => void;
}

export interface SolanaToken {
  address: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
}

export type OhlcvTimeframe = "minute" | "hour" | "day";

export interface CoinGeckoClient {
  /** Returns null when CoinGecko does not track the token. */
  getSolanaToken(address: string): Promise<SolanaToken | null>;
  /** Prices in USD keyed by token address. Tokens CoinGecko does not track are omitted. */
  getSolanaTokenPrices(addresses: readonly string[]): Promise<Map<string, number>>;
  /** Token market data with its top pools, keyed by address. Untracked tokens are omitted. */
  getTokenMarkets(addresses: readonly string[]): Promise<Map<string, TokenMarket>>;
  /** Pools CoinGecko lists for a token (up to `pages` pages of 20), deepest first. */
  getTokenPools(address: string, pages?: number): Promise<Pool[]>;
  /** Pools by address. Unknown pools are omitted. */
  getPools(addresses: readonly string[]): Promise<Map<string, Pool>>;
  /** Recent trades in a pool (last 24h, up to 300), newest first. */
  getPoolTrades(
    pool: string,
    options?: { minVolumeUsd?: number; baseTokenAddress?: string | null },
  ): Promise<Trade[]>;
  /** OHLCV candles in USD, oldest first. `token` is "base", "quote" or a token address. */
  getPoolOhlcv(
    pool: string,
    timeframe: OhlcvTimeframe,
    options?: { aggregate?: number; beforeTimestamp?: number; limit?: number; token?: string },
  ): Promise<Candle[]>;
  getTokenInfo(address: string): Promise<TokenInfo | null>;
  /** The largest holders (default 10, or "max"). Null when the plan or token has no holder data. */
  getTopHolders(address: string, holders?: number | "max"): Promise<TopHolder[] | null>;
  /**
   * A wallet's profit and loss per token on Solana. Null when the plan does not include
   * wallet endpoints or CoinGecko has no Solana data for the wallet.
   */
  getWalletPnl(address: string): Promise<WalletPnl | null>;
  /** A wallet's Solana trades, newest first (up to `pages` pages of 300). Null when unavailable. */
  getWalletTrades(
    address: string,
    options?: { token?: string; pages?: number },
  ): Promise<WalletTrade[] | null>;
  /** Null when the plan or token has no trader data. */
  getTopTraders(address: string): Promise<TopTrader[] | null>;
  /** Pools on Solana matching a name, ticker or address, with their base and quote tokens. */
  searchPools(query: string): Promise<{ pools: Pool[]; tokens: Map<string, TokenMarket> }>;
  searchCoins(query: string): Promise<CoinSearchResult[]>;
  getCoin(id: string): Promise<Coin | null>;
  getTrendingPools(duration?: "5m" | "1h" | "6h" | "24h"): Promise<Pool[]>;
}

export class CoinGeckoError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CoinGeckoError";
    this.status = status;
  }
}

const BASE_URLS: Record<CoinGeckoPlan, string> = {
  pro: "https://pro-api.coingecko.com/api/v3",
  demo: "https://api.coingecko.com/api/v3",
};

const KEY_HEADERS: Record<CoinGeckoPlan, string> = {
  pro: "x-cg-pro-api-key",
  demo: "x-cg-demo-api-key",
};

/** Addresses per on-chain multi call (tokens, pools, prices). Kept low so one value works on every plan. */
export const MAX_ADDRESSES_PER_PRICE_CALL = 30;

interface OnchainTokenResponse {
  data: {
    attributes: {
      address: string;
      name: string;
      symbol: string;
      image_url: string | null;
      price_usd: string | null;
      total_reserve_in_usd: string | null;
      volume_usd: { h24: string | null } | null;
    };
  };
}

interface OnchainTokenPriceResponse {
  data: {
    attributes: {
      token_prices: Record<string, string | null>;
    };
  };
}

interface RawTrader {
  address: string;
  realized_pnl_usd?: string | null;
  unrealized_pnl_usd?: string | null;
  token_balance?: string | null;
  average_buy_price_usd?: string | null;
  average_sell_price_usd?: string | null;
  total_buy_count?: number | null;
  total_sell_count?: number | null;
  total_buy_usd?: string | null;
  total_sell_usd?: string | null;
}

interface RawCoin {
  id: string;
  name: string;
  symbol: string;
  image?: { large?: string };
  platforms?: Record<string, string>;
  detail_platforms?: Record<string, { contract_address?: string; decimal_place?: number | null }>;
  market_cap_rank?: number | null;
  categories?: string[];
  links?: { homepage?: string[] };
  market_data?: {
    current_price?: { usd?: number };
    market_cap?: { usd?: number };
    total_volume?: { usd?: number };
    price_change_percentage_24h?: number | null;
    ath?: { usd?: number };
    ath_change_percentage?: { usd?: number };
  };
}

export function createCoinGeckoClient(options: CoinGeckoClientOptions): CoinGeckoClient {
  if (!options.apiKey) {
    throw new Error("CoinGecko API key is required");
  }

  const fetchImpl = options.fetch ?? globalThis.fetch;
  const baseUrl = BASE_URLS[options.plan];
  const headers = {
    accept: "application/json",
    [KEY_HEADERS[options.plan]]: options.apiKey,
  };
  const timeoutMs = options.timeoutMs ?? 10_000;

  async function get<T>(path: string): Promise<T | null> {
    options.onRequest?.(path);
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      // Timeout or network failure: status 0, reported to callers as "CoinGecko unavailable".
      const reason = error instanceof Error ? error.name : "error";
      throw new CoinGeckoError(`CoinGecko GET ${path.split("?")[0]} unreachable: ${reason}`, 0);
    }

    if (response.status === 404) return null;
    if (!response.ok) {
      // Only the path and status: the response body is not forwarded to callers.
      throw new CoinGeckoError(
        `CoinGecko GET ${path.split("?")[0]} failed with ${response.status}`,
        response.status,
      );
    }
    return (await response.json()) as T;
  }

  /** Paid-only endpoints answer 401/403 on lower plans: report "no data" instead of failing. */
  async function getOptional<T>(path: string, missing = [401, 403]): Promise<T | null> {
    try {
      return await get<T>(path);
    } catch (error) {
      if (error instanceof CoinGeckoError && missing.includes(error.status)) return null;
      throw error;
    }
  }
  /** Wallet endpoints also answer 400/404/422 for networks or wallets they do not cover. */
  const WALLET_MISSING = [400, 401, 403, 404, 422];

  function batches(addresses: readonly string[]): string[][] {
    const out: string[][] = [];
    for (let i = 0; i < addresses.length; i += MAX_ADDRESSES_PER_PRICE_CALL) {
      out.push(addresses.slice(i, i + MAX_ADDRESSES_PER_PRICE_CALL));
    }
    return out;
  }

  return {
    async getSolanaToken(address) {
      const body = await get<OnchainTokenResponse>(
        `/onchain/networks/solana/tokens/${encodeURIComponent(address)}`,
      );
      if (!body) return null;

      const a = body.data.attributes;
      return {
        address: a.address,
        name: a.name,
        symbol: a.symbol,
        imageUrl: a.image_url && a.image_url !== "missing.png" ? a.image_url : null,
        priceUsd: toNumber(a.price_usd),
        liquidityUsd: toNumber(a.total_reserve_in_usd),
        volume24hUsd: toNumber(a.volume_usd?.h24 ?? null),
      };
    },

    async getSolanaTokenPrices(addresses) {
      const prices = new Map<string, number>();

      for (const batch of batches(addresses)) {
        const body = await get<OnchainTokenPriceResponse>(
          `/onchain/simple/networks/solana/token_price/${batch.map(encodeURIComponent).join(",")}`,
        );
        if (!body) continue;

        // CoinGecko lowercases keys, while Solana addresses are case-sensitive base58.
        const byLowercase = new Map(batch.map((address) => [address.toLowerCase(), address]));
        for (const [key, value] of Object.entries(body.data.attributes.token_prices)) {
          const address = byLowercase.get(key.toLowerCase());
          const price = toNumber(value);
          if (address && price !== null) prices.set(address, price);
        }
      }

      return prices;
    },

    async getTokenMarkets(addresses) {
      const markets = new Map<string, TokenMarket>();
      for (const batch of batches(addresses)) {
        const body = await get<{
          data: JsonApiResource<RawTokenAttributes>[];
          included?: JsonApiResource<RawPoolAttributes>[];
        }>(
          `/onchain/networks/solana/tokens/multi/${batch.map(encodeURIComponent).join(",")}?include=top_pools`,
        );
        if (!body) continue;

        const pools = new Map(
          (body.included ?? []).filter((r) => r.type === "pool").map((r) => [r.id, mapPool(r)]),
        );
        const byLowercase = new Map(batch.map((address) => [address.toLowerCase(), address]));
        for (const resource of body.data) {
          const address = byLowercase.get(resource.attributes.address.toLowerCase());
          if (!address) continue;
          const tokenPools = rawRelIds(resource, "top_pools")
            .map((id) => pools.get(id))
            .filter((p): p is Pool => p !== undefined);
          markets.set(address, { ...mapToken(resource, tokenPools), address });
        }
      }
      return markets;
    },

    async getTokenPools(address, pages = 1) {
      const all: Pool[] = [];
      for (let page = 1; page <= pages; page++) {
        const body = await get<{ data: JsonApiResource<RawPoolAttributes>[] }>(
          `/onchain/networks/solana/tokens/${encodeURIComponent(address)}/pools?page=${page}&include=base_token,quote_token,dex`,
        );
        if (!body || body.data.length === 0) break;
        all.push(...body.data.map(mapPool));
        if (body.data.length < 20) break;
      }
      return all.sort((a, b) => b.reserveUsd - a.reserveUsd);
    },

    async getPools(addresses) {
      const pools = new Map<string, Pool>();
      for (const batch of batches(addresses)) {
        const body = await get<{ data: JsonApiResource<RawPoolAttributes>[] }>(
          `/onchain/networks/solana/pools/multi/${batch.map(encodeURIComponent).join(",")}`,
        );
        if (!body) continue;
        const byLowercase = new Map(batch.map((address) => [address.toLowerCase(), address]));
        for (const resource of body.data) {
          const pool = mapPool(resource);
          const address = byLowercase.get(pool.address.toLowerCase()) ?? pool.address;
          pools.set(address, { ...pool, address });
        }
      }
      return pools;
    },

    async getPoolTrades(pool, opts = {}) {
      const query = opts.minVolumeUsd
        ? `?trade_volume_in_usd_greater_than=${opts.minVolumeUsd}`
        : "";
      const body = await get<{ data: JsonApiResource<RawTradeAttributes>[] }>(
        `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/trades${query}`,
      );
      return body ? body.data.map((r) => mapTrade(r, opts.baseTokenAddress ?? null)) : [];
    },

    async getPoolOhlcv(pool, timeframe, opts = {}) {
      const params = new URLSearchParams({ currency: "usd" });
      if (opts.aggregate) params.set("aggregate", String(opts.aggregate));
      if (opts.beforeTimestamp) params.set("before_timestamp", String(opts.beforeTimestamp));
      if (opts.limit) params.set("limit", String(opts.limit));
      if (opts.token) params.set("token", opts.token);
      const body = await get<{ data: { attributes: { ohlcv_list: Candle[] } } }>(
        `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/${timeframe}?${params}`,
      );
      const list = body?.data.attributes.ohlcv_list ?? [];
      return [...list].sort((a, b) => a[0] - b[0]);
    },

    async getTokenInfo(address) {
      const body = await get<{ data: JsonApiResource<RawTokenInfoAttributes> }>(
        `/onchain/networks/solana/tokens/${encodeURIComponent(address)}/info`,
      );
      return body ? mapTokenInfo(body.data) : null;
    },

    async getTopHolders(address, holders = 10) {
      const body = await getOptional<{
        data: {
          attributes: {
            holders: {
              rank: number;
              address: string;
              amount: string | null;
              percentage: string | null;
              value: string | null;
            }[];
          };
        };
      }>(
        `/onchain/networks/solana/tokens/${encodeURIComponent(address)}/top_holders?holders=${holders}`,
      );
      if (!body) return null;
      return body.data.attributes.holders.map((h) => ({
        rank: h.rank,
        address: h.address,
        amount: toNumber(h.amount),
        percentage: toNumber(h.percentage),
        valueUsd: toNumber(h.value),
      }));
    },

    async getWalletPnl(address) {
      const body = await getOptional<{ data: { attributes: RawWalletPnlAttributes } }>(
        `/onchain/wallets/${encodeURIComponent(address)}/pnl?networks=solana&per_page=300`,
        WALLET_MISSING,
      );
      return body?.data?.attributes ? mapWalletPnl(body.data.attributes) : null;
    },

    async getWalletTrades(address, opts = {}) {
      const trades: WalletTrade[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < (opts.pages ?? 1); page++) {
        const params = new URLSearchParams({ per_page: "300" });
        if (opts.token) params.set("token", opts.token);
        if (cursor) params.set("cursor", cursor);
        const body: {
          data: JsonApiResource<RawWalletTradeAttributes>[];
          meta?: { next_cursor?: string | null };
        } | null = await getOptional(
          `/onchain/networks/solana/wallets/${encodeURIComponent(address)}/trades?${params}`,
          WALLET_MISSING,
        );
        if (!body) return page === 0 ? null : trades;
        trades.push(...body.data.map(mapWalletTrade));
        cursor = body.meta?.next_cursor ?? null;
        if (!cursor) break;
      }
      return trades;
    },

    async getTopTraders(address) {
      const body = await getOptional<{ data: { attributes: { traders: RawTrader[] } } }>(
        `/onchain/networks/solana/tokens/${encodeURIComponent(address)}/top_traders?sort=realized_pnl_usd_desc`,
      );
      if (!body) return null;
      return body.data.attributes.traders.map((t) => ({
        address: t.address,
        realizedPnlUsd: toNumber(t.realized_pnl_usd),
        unrealizedPnlUsd: toNumber(t.unrealized_pnl_usd),
        tokenBalance: toNumber(t.token_balance),
        averageBuyPriceUsd: toNumber(t.average_buy_price_usd),
        averageSellPriceUsd: toNumber(t.average_sell_price_usd),
        totalBuyCount: t.total_buy_count ?? null,
        totalSellCount: t.total_sell_count ?? null,
        totalBuyUsd: toNumber(t.total_buy_usd),
        totalSellUsd: toNumber(t.total_sell_usd),
      }));
    },

    async searchPools(query) {
      const params = new URLSearchParams({
        query,
        network: "solana",
        include: "base_token,quote_token",
      });
      const body = await get<{
        data: JsonApiResource<RawPoolAttributes>[];
        included?: JsonApiResource<RawTokenAttributes>[];
      }>(`/onchain/search/pools?${params}`);
      const tokens = new Map<string, TokenMarket>();
      for (const r of body?.included ?? []) {
        if (r.type === "token") tokens.set(r.attributes.address, mapToken(r, []));
      }
      return { pools: (body?.data ?? []).map(mapPool), tokens };
    },

    async searchCoins(query) {
      const body = await get<{
        coins: {
          id: string;
          name: string;
          symbol: string;
          market_cap_rank: number | null;
          thumb: string | null;
        }[];
      }>(`/search?query=${encodeURIComponent(query)}`);
      return (body?.coins ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        symbol: c.symbol,
        marketCapRank: c.market_cap_rank,
        thumb: c.thumb,
      }));
    },

    async getCoin(id) {
      const body = await get<RawCoin>(
        `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&community_data=false&developer_data=false&sparkline=false`,
      );
      if (!body) return null;
      const md = body.market_data;
      return {
        id: body.id,
        name: body.name,
        symbol: body.symbol,
        imageUrl: body.image?.large ?? null,
        solanaAddress:
          body.platforms?.solana || body.detail_platforms?.solana?.contract_address || null,
        marketCapRank: body.market_cap_rank ?? null,
        priceUsd: md?.current_price?.usd ?? null,
        marketCapUsd: md?.market_cap?.usd ?? null,
        volume24hUsd: md?.total_volume?.usd ?? null,
        priceChange24hPct: md?.price_change_percentage_24h ?? null,
        athUsd: md?.ath?.usd ?? null,
        athChangePct: md?.ath_change_percentage?.usd ?? null,
        categories: body.categories ?? [],
        homepage: body.links?.homepage?.find((h) => h) ?? null,
      };
    },

    async getTrendingPools(duration = "24h") {
      const body = await get<{ data: JsonApiResource<RawPoolAttributes>[] }>(
        `/onchain/networks/solana/trending_pools?duration=${duration}`,
      );
      return (body?.data ?? []).map(mapPool);
    },
  };
}

/** Relationship ids with the network prefix kept, to match `included` resources by id. */
function rawRelIds(resource: JsonApiResource<unknown>, name: string): string[] {
  const data = resource.relationships?.[name]?.data;
  if (!data) return [];
  return (Array.isArray(data) ? data : [data]).map((r) => r.id);
}
