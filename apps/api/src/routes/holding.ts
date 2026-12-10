/**
 * While holding: risk score, real profit/loss, the exit line and real vs shown value
 * over time. All from CoinGecko (token info, wallet PnL, top holders, pools) and the
 * wallet's balances on Solana.
 */
import type { TokenInfo } from "@exit-liquidity/coingecko";
import { valueSnapshots, wallets, type Db } from "@exit-liquidity/db";
import { exitLine, realPnl, walletRisk, type WalletValuation } from "@exit-liquidity/market";
import { and, asc, desc, eq, gte } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { RouteDeps } from "../app.ts";
import type { Sessions } from "../auth/session.ts";
import { getTokenBalance } from "../lib/balances.ts";
import { cached } from "../lib/cache.ts";
import { getMarket } from "../lib/markets.ts";
import { isSolanaAddress } from "../lib/solana.ts";
import { tokenInfo } from "./check.ts";
import { getAllPools } from "./exit.ts";
import { SOURCE, walletRealValue } from "./wallets.ts";

const Address = z.string().refine(isSolanaAddress, "Not a Solana address");
const WalletParams = z.object({ address: Address });
const TokenParams = z.object({ address: Address, mint: Address });
const HistoryQuery = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

/** Token info (holders, contract checks) is looked up for the largest holdings only. */
const MAX_INFO_TOKENS = 20;
const PNL_TTL_SECONDS = 600;
const HOLDERS_TTL_SECONDS = 600;
/** Holders checked for the exit line. */
const TOP_HOLDERS = 100;
/** A wallet's value is recorded at most this often from the API (the worker adds more). */
const SNAPSHOT_EVERY_MS = 30 * 60_000;
/** Points returned by the value history. */
export const MAX_HISTORY_POINTS = 500;

/** One value-over-time point for a wallet, with the per-token detail alerts compare against. */
export function snapshotValues(walletAddress: string, valuation: WalletValuation) {
  return {
    walletAddress,
    shownUsd: valuation.totals.shownValueUsd.toFixed(2),
    realUsd: valuation.totals.ifSoldNowUsd.toFixed(2),
    tokens: Object.fromEntries(
      valuation.holdings.map((h) => [
        h.mint,
        {
          shownUsd: h.shownValueUsd,
          realUsd: h.ifSoldNowUsd,
          liquidityUsd: h.liquidityUsd,
          priceUsd: h.priceUsd,
        },
      ]),
    ),
  };
}

/** Records a point unless one was taken in the last half hour. Returns true when it did. */
export async function recordValueIfDue(db: Db, walletAddress: string, valuation: WalletValuation) {
  const [last] = await db
    .select({ takenAt: valueSnapshots.takenAt })
    .from(valueSnapshots)
    .where(eq(valueSnapshots.walletAddress, walletAddress))
    .orderBy(desc(valueSnapshots.takenAt))
    .limit(1);
  if (last && Date.now() - last.takenAt.getTime() < SNAPSHOT_EVERY_MS) return false;
  await db.insert(valueSnapshots).values(snapshotValues(walletAddress, valuation));
  return true;
}

export const holdingRoutes: FastifyPluginAsync<RouteDeps & { sessions: Sessions }> = async (
  app,
  deps,
) => {
  const { db, redis, coingecko, sessions } = deps;

  /** Risk score and real profit/loss for any wallet (public data, also used by Explore). */
  app.get("/wallets/:address/insights", async (request) => {
    const { address } = WalletParams.parse(request.params);
    const valuation = await walletRealValue(deps, address);
    const largest = valuation.holdings.slice(0, MAX_INFO_TOKENS);
    const [infos, pnl] = await Promise.all([
      Promise.all(
        largest.map(
          async (h) => [h.mint, await tokenInfo(deps, h.mint).catch(() => null)] as const,
        ),
      ),
      cached(redis, `cg:wallet-pnl:${address}`, PNL_TTL_SECONDS, () =>
        coingecko.getWalletPnl(address),
      ),
    ]);
    return {
      risk: walletRisk(valuation, new Map<string, TokenInfo | null>(infos)),
      pnl: realPnl(valuation, pnl),
      asOf: valuation.asOf,
      source: SOURCE,
    };
  });

  /** "You are #14 in line": holders with more of this token sell into the same pools. */
  app.get("/wallets/:address/tokens/:mint/exit-line", async (request, reply) => {
    const { address, mint } = TokenParams.parse(request.params);
    const [market, balance] = await Promise.all([
      getMarket(deps, mint),
      getTokenBalance(deps.env.SOLANA_RPC_URL, address, mint),
    ]);
    if (!market || market.priceUsd === null) {
      return reply
        .code(404)
        .send({ error: "not_tracked", message: "This token is not tracked by CoinGecko" });
    }
    const [pools, holders, info] = await Promise.all([
      getAllPools(deps, mint),
      cached(redis, `cg:holders:${mint}`, HOLDERS_TTL_SECONDS, () =>
        coingecko.getTopHolders(mint, TOP_HOLDERS),
      ),
      tokenInfo(deps, mint).catch(() => null),
    ]);
    const line = exitLine({
      wallet: address,
      mint,
      yourAmount: balance.amount,
      priceUsd: market.priceUsd,
      holders,
      pools: pools.length > 0 ? pools : market.pools,
    });
    return {
      ...line,
      distribution: (info?.holdersDistribution ?? []).map((b) => ({
        label: b.label,
        percent: b.pct,
      })),
      source: SOURCE,
    };
  });

  /** Real vs shown value over time for the signed-in wallet; records a point when due. */
  app.get("/me/value-history", { preHandler: sessions.requireWallet }, async (request) => {
    const { days } = HistoryQuery.parse(request.query);
    const [wallet] = await db
      .select({ address: wallets.address })
      .from(wallets)
      .where(eq(wallets.address, request.wallet));
    if (wallet) {
      const valuation = await walletRealValue(deps, request.wallet);
      await recordValueIfDue(db, request.wallet, valuation);
    }
    const since = new Date(Date.now() - days * 86_400_000);
    const points = await db
      .select({
        at: valueSnapshots.takenAt,
        shownUsd: valueSnapshots.shownUsd,
        realUsd: valueSnapshots.realUsd,
      })
      .from(valueSnapshots)
      .where(
        and(eq(valueSnapshots.walletAddress, request.wallet), gte(valueSnapshots.takenAt, since)),
      )
      .orderBy(asc(valueSnapshots.takenAt));
    // A chart needs a few hundred points at most: keep every n-th one and the latest.
    const step = Math.ceil(points.length / MAX_HISTORY_POINTS);
    const thinned =
      step <= 1 ? points : points.filter((_, i) => i % step === 0 || i === points.length - 1);
    return {
      points: thinned.map((p) => ({
        at: p.at.toISOString(),
        shownUsd: Number(p.shownUsd),
        realUsd: Number(p.realUsd),
      })),
      source: SOURCE,
    };
  });
};
