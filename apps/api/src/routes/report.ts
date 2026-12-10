/**
 * Trading report card from the wallet's own history: its recent Solana transactions
 * (RPC) give each sale and what it returned; CoinGecko's OHLCV for the token's deepest
 * pool gives the market price at that moment. Real numbers only: a sale that cannot be
 * priced is counted as unpriced, never estimated.
 */
import type { TokenMarket } from "@exit-liquidity/coingecko";
import {
  findSale,
  liquidPools,
  priceAt,
  QUOTE_MINTS,
  summarizeSales,
  type ParsedTransaction,
  type PricedSale,
  type RawSale,
} from "@exit-liquidity/market";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { RouteDeps } from "../app.ts";
import { cached } from "../lib/cache.ts";
import { getMarkets } from "../lib/markets.ts";
import { isSolanaAddress, rpc } from "../lib/solana.ts";
import { SOURCE } from "./wallets.ts";

const Params = z.object({ address: z.string().refine(isSolanaAddress, "Not a Solana address") });

/** Transactions read per report (newest first). */
export const MAX_TRANSACTIONS = 100;
/** Sales priced per report: each needs one or two CoinGecko OHLCV calls. */
export const MAX_PRICED_SALES = 40;
const REPORT_TTL_SECONDS = 600;
const PARALLEL = 8;

async function inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>) {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  }
  return out;
}

const deepestPool = (mint: string, market: TokenMarket | undefined) =>
  liquidPools(mint, market?.pools ?? []).sort((a, b) => b.reserveUsd - a.reserveUsd)[0] ?? null;

export const reportRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  const rpcUrl = deps.env.SOLANA_RPC_URL;

  /** Price of `mint` (USD) when `at` happened: 5-minute candles, else hourly ones. */
  // Errors from Solana or CoinGecko are not swallowed: a report missing sales because of
  // a busy RPC or a rate limit would be wrong, and would be cached for ten minutes.
  async function marketPrice(pool: string, mint: string, at: number) {
    const minute = await deps.coingecko.getPoolOhlcv(pool, "minute", {
      aggregate: 5,
      beforeTimestamp: at + 300,
      limit: 14,
      token: mint,
    });
    const fine = priceAt(minute, at, 300);
    if (fine) return { ...fine, resolution: "5m" as const };
    const hourly = await deps.coingecko.getPoolOhlcv(pool, "hour", {
      beforeTimestamp: at + 3_600,
      limit: 3,
      token: mint,
    });
    const coarse = priceAt(hourly, at, 3_600);
    return coarse ? { ...coarse, resolution: "1h" as const } : null;
  }

  async function buildReport(wallet: string) {
    const signatures = await rpc<{ signature: string; err: unknown }[]>(
      rpcUrl,
      "getSignaturesForAddress",
      [wallet, { limit: MAX_TRANSACTIONS, commitment: "confirmed" }],
    );
    const ok = signatures.filter((s) => !s.err).map((s) => s.signature);
    const txs = await inBatches(ok, PARALLEL, (signature) =>
      rpc<ParsedTransaction | null>(rpcUrl, "getTransaction", [
        signature,
        { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" },
      ]),
    );
    const raw = txs
      .map((tx) => (tx ? findSale(tx, wallet) : null))
      .filter((s): s is RawSale => s !== null)
      .sort((a, b) => b.at.getTime() - a.at.getTime());
    const toPrice = raw.slice(0, MAX_PRICED_SALES);

    const markets = await getMarkets(deps, [
      ...new Set([
        ...toPrice.map((s) => s.mint),
        QUOTE_MINTS.SOL,
        QUOTE_MINTS.USDC,
        QUOTE_MINTS.USDT,
      ]),
    ]);
    const solPool = deepestPool(QUOTE_MINTS.SOL, markets.get(QUOTE_MINTS.SOL));
    // One SOL price lookup per 5-minute window, shared by the sales in it.
    const solPrices = new Map<number, ReturnType<typeof marketPrice>>();
    const solPriceAt = (at: number) => {
      if (!solPool) return Promise.resolve(null);
      const bucket = Math.floor(at / 300);
      if (!solPrices.has(bucket)) {
        solPrices.set(bucket, marketPrice(solPool.address, QUOTE_MINTS.SOL, at));
      }
      return solPrices.get(bucket)!;
    };

    const priced = await inBatches(
      toPrice,
      PARALLEL / 2,
      async (sale): Promise<PricedSale | null> => {
        const market = markets.get(sale.mint);
        const pool = deepestPool(sale.mint, market);
        if (!market || !pool) return null;
        const at = Math.floor(sale.at.getTime() / 1000);
        const token = await marketPrice(pool.address, sale.mint, at);
        if (!token) return null;
        let receivedUsd: number | null = null;
        if (sale.received.symbol === "SOL") {
          const sol = await solPriceAt(at);
          receivedUsd = sol ? sale.received.amount * sol.price : null;
        } else {
          // Stablecoins at CoinGecko's current price for them.
          const stable = markets.get(QUOTE_MINTS[sale.received.symbol])?.priceUsd ?? null;
          receivedUsd = stable === null ? null : sale.received.amount * stable;
        }
        if (receivedUsd === null) return null;
        const marketValueUsd = sale.amount * token.price;
        const slippageUsd = marketValueUsd - receivedUsd;
        return {
          signature: sale.signature,
          at: sale.at.toISOString(),
          mint: sale.mint,
          symbol: market.symbol,
          amount: sale.amount,
          receivedUsd,
          receivedSymbol: sale.received.symbol,
          marketValueUsd,
          slippageUsd,
          slippagePct: marketValueUsd > 0 ? slippageUsd / marketValueUsd : 0,
          priceResolution: token.resolution,
          priorHourChange: token.priorHourChange,
        };
      },
    );
    const sales = priced.filter((s): s is PricedSale => s !== null);
    const times = toPrice.map((s) => s.at.getTime());
    const fetched = txs.filter((tx) => tx !== null).length;
    return {
      available: true,
      reason:
        raw.length === 0
          ? `No token sales for SOL, USDC or USDT in this wallet's last ${fetched} transactions.`
          : null,
      period: {
        from: times.length ? new Date(Math.min(...times)).toISOString() : null,
        to: times.length ? new Date(Math.max(...times)).toISOString() : null,
      },
      transactionsChecked: fetched,
      sales: sales.map(({ priorHourChange: _p, ...s }) => s),
      ...summarizeSales(sales),
      /** Sales checked but not priced (CoinGecko had no pool or candle for them). */
      unpriced: toPrice.length - sales.length,
      /** Older sales beyond the newest MAX_PRICED_SALES, not checked. */
      notChecked: raw.length - toPrice.length,
      source: SOURCE,
    };
  }

  app.get("/wallets/:address/report-card", async (request) => {
    const { address } = Params.parse(request.params);
    return cached(deps.redis, `report:${address}`, REPORT_TTL_SECONDS, () => buildReport(address));
  });
};
