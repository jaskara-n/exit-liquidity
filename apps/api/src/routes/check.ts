import type { Coin, Pool, TokenInfo, TokenMarket } from "@exit-liquidity/coingecko";
import {
  liquidPools,
  roundTrip,
  SAFE_SIZE_LOSSES,
  safeBuySize,
  LIQUID_QUOTE_MINTS,
} from "@exit-liquidity/market";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { RouteDeps } from "../app.ts";
import { cached } from "../lib/cache.ts";
import { getMarket, getMarkets } from "../lib/markets.ts";
import { isSolanaAddress } from "../lib/solana.ts";
import { getAllPools } from "./exit.ts";
import { SOURCE } from "./wallets.ts";

const SearchQuery = z.object({ q: z.string().trim().min(1).max(64) });
const CheckParams = z.object({ mint: z.string().refine(isSolanaAddress, "Not a Solana address") });
const CheckQuery = z.object({ amount: z.coerce.number().positive().max(1e12).default(1_000) });

const SEARCH_TTL_SECONDS = 300;
const INFO_TTL_SECONDS = 600;
/** CoinGecko coin pages fetched per search to confirm which mint is the listed one. */
const MAX_COIN_LOOKUPS = 3;

export interface SearchResult {
  mint: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  coingeckoCoinId: string | null;
  /** True when CoinGecko's coin page lists this exact mint as the token's Solana address. */
  listed: boolean;
  marketCapRank: number | null;
}

async function coinById(deps: RouteDeps, id: string): Promise<Coin | null> {
  return cached(deps.redis, `cg:coin:${id}`, INFO_TTL_SECONDS, () => deps.coingecko.getCoin(id));
}

export async function tokenInfo(
  deps: Pick<RouteDeps, "redis" | "coingecko">,
  mint: string,
): Promise<TokenInfo | null> {
  return cached(deps.redis, `cg:info:${mint}`, INFO_TTL_SECONDS, () =>
    deps.coingecko.getTokenInfo(mint),
  );
}

/**
 * Tokens matching a name or ticker on Solana, marking the one CoinGecko lists.
 * Copycats share tickers; only CoinGecko's coin page ties a ticker to one mint.
 */
export async function searchTokens(deps: RouteDeps, query: string): Promise<SearchResult[]> {
  const q = query.toLowerCase();
  const [poolSearch, coins] = await Promise.all([
    isSolanaAddress(query)
      ? Promise.resolve({ pools: [] as Pool[], tokens: new Map<string, TokenMarket>() })
      : deps.coingecko.searchPools(query),
    isSolanaAddress(query) ? Promise.resolve([]) : deps.coingecko.searchCoins(query),
  ]);

  const candidates = new Set<string>();
  if (isSolanaAddress(query)) candidates.add(query);
  for (const token of poolSearch.tokens.values()) {
    if (LIQUID_QUOTE_MINTS.has(token.address) && !token.symbol.toLowerCase().includes(q)) continue;
    if (token.symbol.toLowerCase().includes(q) || token.name.toLowerCase().includes(q)) {
      candidates.add(token.address);
    }
  }

  // Coins CoinGecko ranks for this query: fetch their pages to learn their Solana mints.
  const coinPages = await Promise.all(
    coins.slice(0, MAX_COIN_LOOKUPS).map((c) => coinById(deps, c.id)),
  );
  const listedMints = new Map<string, Coin>();
  for (const coin of coinPages) {
    if (coin?.solanaAddress) {
      listedMints.set(coin.solanaAddress, coin);
      candidates.add(coin.solanaAddress);
    }
  }

  const markets = await getMarkets(deps, [...candidates].slice(0, 30));
  const results: SearchResult[] = [];
  for (const [mint, market] of markets) {
    let coin = listedMints.get(mint) ?? null;
    if (!coin && market.coingeckoCoinId && listedMints.size < MAX_COIN_LOOKUPS + 2) {
      coin = await coinById(deps, market.coingeckoCoinId);
      if (coin?.solanaAddress) listedMints.set(coin.solanaAddress, coin);
    }
    results.push({
      mint,
      name: market.name,
      symbol: market.symbol,
      imageUrl: market.imageUrl,
      priceUsd: market.priceUsd,
      liquidityUsd: market.liquidityUsd,
      volume24hUsd: market.volume24hUsd,
      coingeckoCoinId: market.coingeckoCoinId,
      listed: coin?.solanaAddress === mint,
      marketCapRank: coin?.solanaAddress === mint ? coin.marketCapRank : null,
    });
  }
  return results
    .sort(
      (a, b) =>
        Number(b.listed) - Number(a.listed) || (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0),
    )
    .slice(0, 12);
}

function sumTransactions(pools: readonly Pool[]) {
  let buys = 0;
  let sells = 0;
  let buyers = 0;
  let sellers = 0;
  let any = false;
  for (const p of pools) {
    if (!p.transactions24h) continue;
    any = true;
    buys += p.transactions24h.buys;
    sells += p.transactions24h.sells;
    buyers += p.transactions24h.buyers ?? 0;
    sellers += p.transactions24h.sellers ?? 0;
  }
  return any ? { buys, sells, buyers, sellers } : null;
}

export const checkRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  app.get("/search", async (request) => {
    const { q } = SearchQuery.parse(request.query);
    const results = await cached(deps.redis, `search:${q.toLowerCase()}`, SEARCH_TTL_SECONDS, () =>
      searchTokens(deps, q),
    );
    return { query: q, results, source: SOURCE };
  });

  app.get("/tokens/:mint/check", async (request, reply) => {
    const { mint } = CheckParams.parse(request.params);
    const { amount } = CheckQuery.parse(request.query);

    const market = await getMarket(deps, mint);
    if (!market || market.priceUsd === null) {
      return reply
        .code(404)
        .send({ error: "not_tracked", message: "This token is not tracked by CoinGecko" });
    }
    const [allPools, info, coin] = await Promise.all([
      getAllPools(deps, mint),
      tokenInfo(deps, mint),
      market.coingeckoCoinId ? coinById(deps, market.coingeckoCoinId) : Promise.resolve(null),
    ]);
    const pools = liquidPools(mint, allPools.length > 0 ? allPools : market.pools);
    const trip = roundTrip(amount, pools);
    const deepest = pools[0] ?? null;
    const oldest = pools
      .map((p) => p.createdAt)
      .filter((d): d is string => d !== null)
      .sort()[0];

    return {
      token: {
        mint,
        name: market.name,
        symbol: market.symbol,
        imageUrl: market.imageUrl,
        priceUsd: market.priceUsd,
      },
      realToken: {
        coingeckoCoinId: market.coingeckoCoinId,
        listed: coin?.solanaAddress === mint,
        listedMint: coin?.solanaAddress ?? null,
        coinName: coin?.name ?? null,
        marketCapRank: coin?.marketCapRank ?? null,
      },
      roundTrip: {
        amountUsd: amount,
        tokensWorthUsd: trip.tokensWorthUsd,
        returnUsd: trip.returnUsd,
        lossUsd: amount - trip.returnUsd,
        lossPct: amount > 0 ? 1 - trip.returnUsd / amount : 0,
      },
      safeSizes: SAFE_SIZE_LOSSES.map((maxLoss) => ({
        maxLoss,
        amountUsd: safeBuySize(pools, maxLoss),
      })),
      health: {
        liquidityUsd: pools.reduce((s, p) => s + p.reserveUsd, 0),
        volume24hUsd: market.volume24hUsd,
        fdvUsd: market.fdvUsd,
        marketCapUsd: market.marketCapUsd,
        priceChange24hPct: deepest?.priceChange24hPct ?? null,
        transactions24h: sumTransactions(pools),
        poolCount: pools.length,
        oldestPoolCreatedAt: oldest ?? null,
        lockedLiquidityPct: deepest?.lockedLiquidityPct ?? null,
        holdersCount: info?.holdersCount ?? null,
        holdersDistribution: info?.holdersDistribution ?? [],
        mintable: info?.mintable ?? null,
        freezable: info?.freezable ?? null,
        isHoneypot: info?.isHoneypot ?? null,
        gtScore: info?.gtScore ?? null,
        gtVerified: info?.gtVerified ?? null,
        websites: info?.websites ?? [],
        categories: coin?.categories.length ? coin.categories : (info?.categories ?? []),
      },
      pools: pools.slice(0, 5).map((p) => ({
        address: p.address,
        name: p.name,
        dex: p.dex,
        reserveUsd: p.reserveUsd,
        volume24hUsd: p.volume24hUsd,
      })),
      asOf: new Date().toISOString(),
      source: SOURCE,
    };
  });
};
