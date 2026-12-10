/**
 * Explore: the tokens where selling is costliest right now (CoinGecko's trending
 * Solana pools, priced against their own pool depth) and backtests of exits during a
 * token's past dumps (CoinGecko hourly OHLCV). Wallet lookup reuses the wallet routes.
 */
import {
  backtestDump,
  exitsAtSizes,
  findDumps,
  liquidPools,
  QUOTE_MINTS,
  type OhlcvCandle,
} from "@exit-liquidity/market";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { RouteDeps } from "../app.ts";
import { cached } from "../lib/cache.ts";
import { getMarkets } from "../lib/markets.ts";
import { isSolanaAddress } from "../lib/solana.ts";
import { SOURCE } from "./wallets.ts";

export const EXIT_SIZES_USD = [1_000, 10_000];
export const BACKTEST_POSITION_USD = 1_000;
const WORST_EXITS_LIMIT = 25;
const QUOTES = new Set<string>(Object.values(QUOTE_MINTS));

const BacktestParams = z.object({
  mint: z.string().refine(isSolanaAddress, "Not a Solana address"),
});
const BacktestQuery = z.object({ days: z.coerce.number().int().min(2).max(41).default(30) });

export const BACKTEST_NOTE =
  "Uses CoinGecko's real hourly prices for the token's deepest pool. CoinGecko keeps no " +
  "history of pool liquidity, so these results leave out price impact: a real sale of this " +
  "size would have returned less, and more so in the thinnest hours. Past dumps don't " +
  "predict future ones.";

export const exploreRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  app.get("/explore/worst-exits", async () =>
    cached(deps.redis, "explore:worst-exits", 300, async () => {
      const [day, hour] = await Promise.all([
        deps.coingecko.getTrendingPools("24h"),
        deps.coingecko.getTrendingPools("1h").catch(() => []),
      ]);
      const mints = new Set<string>();
      for (const pool of [...day, ...hour]) {
        for (const mint of [pool.baseTokenAddress, pool.quoteTokenAddress]) {
          if (mint && !QUOTES.has(mint)) mints.add(mint);
        }
      }
      const markets = await getMarkets(deps, [...mints]);
      const tokens = [...markets.values()]
        .map((m) => {
          const pools = liquidPools(m.address, m.pools);
          const deepest = [...pools].sort((a, b) => b.reserveUsd - a.reserveUsd)[0];
          return {
            mint: m.address,
            symbol: m.symbol,
            name: m.name,
            imageUrl: m.imageUrl,
            priceUsd: m.priceUsd,
            liquidityUsd: pools.reduce((s, p) => s + p.reserveUsd, 0),
            volume24hUsd: m.volume24hUsd,
            priceChange24hPct: deepest?.priceChange24hPct ?? null,
            poolCount: pools.length,
            exits: exitsAtSizes(m.address, m.pools, EXIT_SIZES_USD),
          };
        })
        .filter((t) => t.poolCount > 0 && t.priceUsd !== null)
        .sort((a, b) => b.exits[0]!.lossPct - a.exits[0]!.lossPct)
        .slice(0, WORST_EXITS_LIMIT);
      return {
        generatedAt: new Date().toISOString(),
        sizesUsd: EXIT_SIZES_USD,
        tokens,
        source: SOURCE,
      };
    }),
  );

  app.get("/explore/backtests/:mint", async (request) => {
    const { mint } = BacktestParams.parse(request.params);
    const { days } = BacktestQuery.parse(request.query);
    return cached(deps.redis, `explore:backtest:${mint}:${days}`, 1_800, async () => {
      const base = {
        mint,
        symbol: null as string | null,
        pool: null as { address: string; name: string } | null,
        candleSeconds: 3_600,
        from: null as string | null,
        to: null as string | null,
        positionUsd: BACKTEST_POSITION_USD,
        note: BACKTEST_NOTE,
        dumps: [] as unknown[],
        source: SOURCE,
      };
      const market = (await getMarkets(deps, [mint])).get(mint);
      if (!market) {
        return { ...base, available: false, reason: "CoinGecko doesn't track this token." };
      }
      const pool = [...liquidPools(mint, market.pools)].sort(
        (a, b) => b.reserveUsd - a.reserveUsd,
      )[0];
      if (!pool) {
        return {
          ...base,
          symbol: market.symbol,
          available: false,
          reason: "CoinGecko lists no pool with liquidity for this token.",
        };
      }
      const candles = (await deps.coingecko.getPoolOhlcv(pool.address, "hour", {
        limit: days * 24,
        token: mint,
      })) as OhlcvCandle[];
      const iso = (s: number) => new Date(s * 1000).toISOString();
      const withPool = {
        ...base,
        symbol: market.symbol,
        pool: { address: pool.address, name: pool.name },
        from: candles.length ? iso(candles[0]![0]) : null,
        to: candles.length ? iso(candles.at(-1)![0]) : null,
      };
      if (candles.length < 3) {
        return {
          ...withPool,
          available: false,
          reason: "CoinGecko has too little price history for this pool.",
        };
      }
      const dumps = findDumps(candles, { minDrop: 0.2, windowCandles: 24, max: 5 });
      return {
        ...withPool,
        available: true,
        reason:
          dumps.length === 0
            ? `No fall of 20% or more within a day in the last ${days} days.`
            : null,
        dumps: dumps.map((d) => ({
          start: iso(candles[d.peak]![0]),
          peakAt: iso(candles[d.peak]![0]),
          troughAt: iso(candles[d.trough]![0]),
          end: iso(candles[d.end]![0]),
          peakPrice: d.peakPrice,
          troughPrice: d.troughPrice,
          dropPct: d.dropPct,
          strategies: backtestDump(candles, d, BACKTEST_POSITION_USD).map((s) => ({
            ...s,
            soldAt: s.soldAt.map(iso),
          })),
        })),
      };
    });
  });
};
