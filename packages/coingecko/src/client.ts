/**
 * CoinGecko API client for server processes (API and worker).
 *
 * The API key is sent in a request header, never in the URL, so it cannot leak
 * through logged URLs or error messages.
 */

export type CoinGeckoPlan = "pro" | "demo";

export interface CoinGeckoClientOptions {
  apiKey: string;
  plan: CoinGeckoPlan;
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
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

export interface CoinGeckoClient {
  /** Returns null when CoinGecko does not track the token. */
  getSolanaToken(address: string): Promise<SolanaToken | null>;
  /** Prices in USD keyed by token address. Tokens CoinGecko does not track are omitted. */
  getSolanaTokenPrices(addresses: readonly string[]): Promise<Map<string, number>>;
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

/** Addresses per on-chain price call. Kept low so one value works on every CoinGecko plan. */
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
    const response = await fetchImpl(`${baseUrl}${path}`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status === 404) return null;
    if (!response.ok) {
      // Only the path and status: the response body is not forwarded to callers.
      throw new CoinGeckoError(`CoinGecko GET ${path} failed with ${response.status}`, response.status);
    }
    return (await response.json()) as T;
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

      for (let i = 0; i < addresses.length; i += MAX_ADDRESSES_PER_PRICE_CALL) {
        const batch = addresses.slice(i, i + MAX_ADDRESSES_PER_PRICE_CALL);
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
  };
}

function toNumber(value: string | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
