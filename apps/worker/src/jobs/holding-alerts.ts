/**
 * Watches the wallets that turned push alerts on, without webhooks: every run reads
 * each wallet's balances from Solana and its tokens' prices, pools and trades from
 * CoinGecko, records the wallet's shown and real value, and writes a notification when
 * liquidity is pulled, a pool moves, whales sell, a stop-loss on real value is crossed,
 * or the daily digest is due. `sendPushes` then delivers new notifications by Web Push.
 */
import type { CoinGeckoClient, Pool, TokenMarket } from "@exit-liquidity/coingecko";
import {
  alertMarks,
  alertSettings,
  notifications,
  pushSubscriptions,
  valueSnapshots,
  type Db,
} from "@exit-liquidity/db";
import {
  liquidityDrop,
  liquidityPulled,
  liquidPools,
  valueWallet,
  type ValuedHolding,
  type WalletValuation,
} from "@exit-liquidity/market";
import { getWalletHoldings } from "@exit-liquidity/solana";
import { and, desc, eq, gte, inArray, isNull, lt, lte } from "drizzle-orm";

type Settings = typeof alertSettings.$inferSelect;
type Snapshot = typeof valueSnapshots.$inferSelect;

export interface HoldingDeps {
  db: Db;
  coingecko: CoinGeckoClient;
  rpcUrl: string;
  log: (level: "info" | "error", msg: string, fields?: Record<string, unknown>) => void;
  now?: () => Date;
}

/** Holdings priced per wallet; the rest are not watched. */
const MAX_WATCHED_TOKENS = 100;
/** Tokens worth less than this (now and at recent checks) are not alerted on. */
const MIN_ALERT_VALUE_USD = 1;
/** Pool trades are fetched for the largest holdings only (one call each). */
const MAX_TRADE_CHECKS = 10;
/** Liquidity is compared against the highest level seen in this window. */
const LIQUIDITY_BASELINE_MS = 6 * 3_600_000;
/** Value snapshots older than this are deleted. */
const SNAPSHOT_RETENTION_MS = 400 * 86_400_000;
const HOUR = 3_600_000;
/** Wallets watched per run. */
const MAX_WATCHED_WALLETS = 500;
/** Wallets without push whose settings haven't changed for this long are not watched. */
const INACTIVE_AFTER_MS = 90 * 86_400_000;

export interface Alert {
  key: string;
  cooldownMs: number;
  kind: string;
  title: string;
  body: string;
  url: string | null;
  data: Record<string, unknown>;
}

const usd = (n: number) =>
  n >= 1000
    ? `$${Math.round(n).toLocaleString("en-US")}`
    : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

const deepest = (mint: string, market: TokenMarket | undefined): Pool | null =>
  liquidPools(mint, market?.pools ?? []).sort((a, b) => b.reserveUsd - a.reserveUsd)[0] ?? null;

const shortMint = (mint: string) => `${mint.slice(0, 4)}…${mint.slice(-4)}`;

/**
 * The alerts for one wallet now, given the watcher's earlier snapshots. Pure apart from
 * the trades lookup, so each rule is testable.
 */
export async function findAlerts(args: {
  settings: Settings;
  valuation: WalletValuation;
  markets: ReadonlyMap<string, TokenMarket>;
  /** The watcher's own latest snapshot (never one the API recorded). */
  previous: Snapshot | null;
  /** The watcher's snapshot from about 24 hours ago, if there is one. */
  dayAgo: Snapshot | null;
  /**
   * The watcher's snapshots from the last few hours: liquidity is compared against the
   * highest level in them, so a pool drained a little at a time still alerts.
   */
  recent?: readonly Snapshot[];
  /** Mints the wallet still holds, including ones CoinGecko no longer prices. */
  held?: ReadonlySet<string>;
  now: Date;
  getTrades: CoinGeckoClient["getPoolTrades"];
}): Promise<Alert[]> {
  const { settings, valuation, markets, previous, now } = args;
  const alerts: Alert[] = [];
  const snapshots = [...(previous ? [previous] : []), ...(args.recent ?? [])];
  const lastWorth = (mint: string) =>
    Math.max(0, ...snapshots.map((s) => s.tokens[mint]?.shownUsd ?? 0));
  const hasStop = (mint: string) => settings.stopLosses.some((s) => s.mint === mint);
  // A token that collapsed below $1 stays watched: that is when its alerts matter most.
  const watched = valuation.holdings.filter(
    (h) =>
      h.shownValueUsd >= MIN_ALERT_VALUE_USD ||
      lastWorth(h.mint) >= MIN_ALERT_VALUE_USD ||
      hasStop(h.mint),
  );
  const baselineLiquidity = (mint: string) => {
    const levels = snapshots
      .map((s) => s.tokens[mint]?.liquidityUsd)
      .filter((x): x is number => typeof x === "number");
    return levels.length > 0 ? Math.max(...levels) : null;
  };

  for (const h of watched) {
    const before = baselineLiquidity(h.mint);
    if (settings.liquidityPulled && before !== null && liquidityPulled(before, h.liquidityUsd)) {
      const drop = Math.round(liquidityDrop(before, h.liquidityUsd) * 100);
      alerts.push({
        key: `liq:${h.mint}`,
        cooldownMs: 6 * HOUR,
        kind: "liquidity_pulled",
        title: `${h.symbol}: liquidity pulled`,
        body: `Pool liquidity fell ${drop}% (${usd(before)} → ${usd(
          h.liquidityUsd,
        )}). Selling all now returns ${usd(h.ifSoldNowUsd)} of ${usd(h.shownValueUsd)} shown.`,
        url: `/exit/${h.mint}`,
        data: { mint: h.mint, beforeUsd: before, nowUsd: h.liquidityUsd },
      });
    }

    const pool = deepest(h.mint, markets.get(h.mint));
    const move = pool?.priceChange1hPct ?? null;
    if (settings.poolMoved && pool && move !== null && Math.abs(move) >= settings.poolMovePct) {
      const direction = move > 0 ? "up" : "down";
      alerts.push({
        key: `move:${h.mint}:${direction}`,
        cooldownMs: 2 * HOUR,
        kind: "pool_moved",
        title: `${h.symbol} ${direction} ${Math.abs(Math.round(move))}% in an hour`,
        body: `${pool.name} moved ${move > 0 ? "+" : ""}${move.toFixed(1)}% in the last hour. Your ${
          h.symbol
        } shows ${usd(h.shownValueUsd)}; selling now returns ${usd(h.ifSoldNowUsd)}.`,
        url: `/exit/${h.mint}`,
        data: { mint: h.mint, pool: pool.address, changePct: move },
      });
    }

    const stop = settings.stopLosses.find((s) => s.mint === h.mint);
    if (stop && h.ifSoldNowUsd < stop.belowUsd) {
      alerts.push({
        // The threshold is part of the key, so raising it alerts again straight away.
        key: `stop:${h.mint}:${stop.belowUsd}`,
        cooldownMs: 24 * HOUR,
        kind: "stop_loss",
        title: `${h.symbol} real value below ${usd(stop.belowUsd)}`,
        body: `Selling all your ${h.symbol} now would return ${usd(h.ifSoldNowUsd)} (shown value ${usd(
          h.shownValueUsd,
        )}).`,
        url: `/exit/${h.mint}`,
        data: { mint: h.mint, realUsd: h.ifSoldNowUsd, belowUsd: stop.belowUsd },
      });
    }
  }

  // Tokens still held that CoinGecko no longer prices or lists a pool for: their pools
  // were most likely pulled, and selling now returns nothing CoinGecko can measure.
  const valued = new Set(valuation.holdings.map((h) => h.mint));
  for (const mint of args.held ?? []) {
    if (valued.has(mint)) continue;
    const worth = lastWorth(mint);
    const stop = settings.stopLosses.find((s) => s.mint === mint);
    if (settings.liquidityPulled && worth >= MIN_ALERT_VALUE_USD) {
      alerts.push({
        key: `liq:${mint}`,
        cooldownMs: 6 * HOUR,
        kind: "liquidity_pulled",
        title: `${shortMint(mint)}: no longer priced`,
        body: `CoinGecko no longer lists a price or a pool with liquidity for this token. It showed ${usd(
          worth,
        )} at an earlier check.`,
        url: `/exit/${mint}`,
        data: { mint, beforeUsd: baselineLiquidity(mint), nowUsd: null },
      });
    }
    if (stop) {
      alerts.push({
        key: `stop:${mint}:${stop.belowUsd}`,
        cooldownMs: 24 * HOUR,
        kind: "stop_loss",
        title: `${shortMint(mint)} real value below ${usd(stop.belowUsd)}`,
        body: "CoinGecko no longer prices this token or lists a pool with liquidity for it.",
        url: `/exit/${mint}`,
        data: { mint, realUsd: null, belowUsd: stop.belowUsd },
      });
    }
  }

  if (settings.whaleSells) {
    const since = previous ? previous.takenAt.getTime() : now.getTime() - HOUR;
    const largest = [...watched]
      .sort((a, b) => b.shownValueUsd - a.shownValueUsd)
      .slice(0, MAX_TRADE_CHECKS);
    for (const h of largest) {
      const pool = deepest(h.mint, markets.get(h.mint));
      if (!pool) continue;
      // One failed trades lookup (a rate limit, say) skips only this token's whale check.
      const trades = await args
        .getTrades(pool.address, {
          minVolumeUsd: settings.whaleMinUsd,
          baseTokenAddress: pool.baseTokenAddress,
        })
        .catch(() => null);
      if (!trades) continue;
      const sells = trades.filter((t) => {
        const sellsToken =
          (pool.baseTokenAddress === h.mint && t.kind === "sell") ||
          (pool.quoteTokenAddress === h.mint && t.kind === "buy");
        // The wallet's own sales are not "whales".
        return (
          sellsToken &&
          t.fromAddress !== settings.walletAddress &&
          new Date(t.blockTimestamp).getTime() > since
        );
      });
      if (sells.length === 0) continue;
      const total = sells.reduce((s, t) => s + t.volumeUsd, 0);
      const wallets = new Set(sells.map((t) => t.fromAddress)).size;
      alerts.push({
        // At most one whale alert per token every 6 hours, however many sales there are.
        key: `whale:${h.mint}`,
        cooldownMs: 6 * HOUR,
        kind: "whale_sells",
        title: `${h.symbol}: whales sold ${usd(total)}`,
        body: `${sells.length} sale${sells.length === 1 ? "" : "s"} of ${usd(
          settings.whaleMinUsd,
        )}+ by ${wallets} wallet${wallets === 1 ? "" : "s"} in ${pool.name} since the last check.`,
        url: `/exit/${h.mint}`,
        data: {
          mint: h.mint,
          pool: pool.address,
          totalUsd: total,
          txs: sells.map((t) => t.txHash),
        },
      });
    }
  }

  if (settings.dailyDigest && now.getUTCHours() === settings.digestHourUtc) {
    const t = valuation.totals;
    const change = args.dayAgo ? t.ifSoldNowUsd - Number(args.dayAgo.realUsd) : null;
    const worst = [...watched].sort((a, b) => b.gapUsd - a.gapUsd)[0];
    alerts.push({
      key: `digest:${now.toISOString().slice(0, 10)}`,
      cooldownMs: 20 * HOUR,
      kind: "daily_digest",
      title: "Your daily exit check",
      body: [
        `Shown ${usd(t.shownValueUsd)}, if sold now ${usd(t.ifSoldNowUsd)}.`,
        change === null
          ? null
          : `Real value ${change >= 0 ? "+" : "−"}${usd(Math.abs(change))} in 24h.`,
        worst && worst.gapUsd > 0
          ? `Biggest gap: ${worst.symbol} (${usd(worst.gapUsd)} lost to selling now).`
          : null,
      ]
        .filter(Boolean)
        .join(" "),
      url: "/",
      data: { shownUsd: t.shownValueUsd, realUsd: t.ifSoldNowUsd },
    });
  }
  return alerts;
}

/**
 * Writes the alert unless the same key fired within its cooldown. Returns true when
 * written. Claiming the mark is one statement, so two overlapping runs can't both fire.
 */
async function fire(db: Db, wallet: string, alert: Alert, now: Date) {
  return db.transaction(async (tx) => {
    const claimed = await tx
      .insert(alertMarks)
      .values({ walletAddress: wallet, key: alert.key, firedAt: now })
      .onConflictDoUpdate({
        target: [alertMarks.walletAddress, alertMarks.key],
        set: { firedAt: now },
        setWhere: lt(alertMarks.firedAt, new Date(now.getTime() - alert.cooldownMs)),
      })
      .returning({ key: alertMarks.key });
    if (claimed.length === 0) return false;
    await tx.insert(notifications).values({
      walletAddress: wallet,
      kind: alert.kind,
      title: alert.title,
      body: alert.body,
      url: alert.url,
      data: alert.data,
    });
    return true;
  });
}

export async function valueOf(
  deps: Pick<HoldingDeps, "coingecko" | "rpcUrl">,
  wallet: string,
  /** Mints watched first (stop-losses, tokens worth something at the last check). */
  priority: ReadonlySet<string> = new Set(),
): Promise<{
  valuation: WalletValuation;
  markets: Map<string, TokenMarket>;
  held: Set<string>;
}> {
  // Raw amounts say nothing about value, so known tokens go first: otherwise a pile of
  // airdropped dust with huge supplies could push real holdings out of the watched set.
  const holdings = (await getWalletHoldings(deps.rpcUrl, wallet))
    .sort(
      (a, b) =>
        Number(b.native) - Number(a.native) ||
        Number(priority.has(b.mint)) - Number(priority.has(a.mint)) ||
        b.amount - a.amount,
    )
    .slice(0, MAX_WATCHED_TOKENS);
  const markets = await deps.coingecko.getTokenMarkets(holdings.map((h) => h.mint));
  return {
    valuation: valueWallet(holdings, markets),
    markets,
    held: new Set(holdings.filter((h) => h.amount > 0).map((h) => h.mint)),
  };
}

const snapshotTokens = (holdings: ValuedHolding[]) =>
  Object.fromEntries(
    holdings.map((h) => [
      h.mint,
      {
        shownUsd: h.shownValueUsd,
        realUsd: h.ifSoldNowUsd,
        liquidityUsd: h.liquidityUsd,
        priceUsd: h.priceUsd,
      },
    ]),
  );

/**
 * One run over every wallet with alerts on and at least one push subscription (signing
 * in is free, so wallets that can't receive pushes are not watched).
 */
export async function watchHoldings(deps: HoldingDeps) {
  const now = deps.now?.() ?? new Date();
  const subscribed = new Set(
    (
      await deps.db
        .selectDistinct({ wallet: pushSubscriptions.walletAddress })
        .from(pushSubscriptions)
    ).map((s) => s.wallet),
  );
  // Signing in is free, so the watched set is bounded: wallets that can receive pushes,
  // then wallets whose settings changed recently (they read alerts in the app).
  const all = (await deps.db.select().from(alertSettings))
    .filter(
      (s) =>
        subscribed.has(s.walletAddress) ||
        now.getTime() - s.updatedAt.getTime() < INACTIVE_AFTER_MS,
    )
    .sort(
      (a, b) =>
        Number(subscribed.has(b.walletAddress)) - Number(subscribed.has(a.walletAddress)) ||
        b.updatedAt.getTime() - a.updatedAt.getTime(),
    )
    .slice(0, MAX_WATCHED_WALLETS);
  await deps.db
    .delete(valueSnapshots)
    .where(lt(valueSnapshots.takenAt, new Date(now.getTime() - SNAPSHOT_RETENTION_MS)));
  let fired = 0;
  for (const settings of all) {
    const wallet = settings.walletAddress;
    try {
      const mine = and(
        eq(valueSnapshots.walletAddress, wallet),
        eq(valueSnapshots.source, "worker"),
      );
      const recent = await deps.db
        .select()
        .from(valueSnapshots)
        .where(
          and(mine, gte(valueSnapshots.takenAt, new Date(now.getTime() - LIQUIDITY_BASELINE_MS))),
        )
        .orderBy(desc(valueSnapshots.takenAt));
      const [previous] =
        recent.length > 0
          ? recent
          : await deps.db
              .select()
              .from(valueSnapshots)
              .where(mine)
              .orderBy(desc(valueSnapshots.takenAt))
              .limit(1);
      // The digest's "in 24h" compares against a point 24–26 hours old, or says nothing.
      const [dayAgo] = await deps.db
        .select()
        .from(valueSnapshots)
        .where(
          and(
            mine,
            lte(valueSnapshots.takenAt, new Date(now.getTime() - 24 * HOUR)),
            gte(valueSnapshots.takenAt, new Date(now.getTime() - 26 * HOUR)),
          ),
        )
        .orderBy(desc(valueSnapshots.takenAt))
        .limit(1);
      const priority = new Set([
        ...settings.stopLosses.map((s) => s.mint),
        ...Object.keys(previous?.tokens ?? {}),
      ]);
      const { valuation, markets, held } = await valueOf(deps, wallet, priority);
      const alerts = await findAlerts({
        settings,
        valuation,
        markets,
        previous: previous ?? null,
        dayAgo: dayAgo ?? null,
        recent,
        held,
        now,
        getTrades: (pool, options) => deps.coingecko.getPoolTrades(pool, options),
      });
      for (const alert of alerts) if (await fire(deps.db, wallet, alert, now)) fired++;
      // Recorded after the alerts, so a failed run is compared against the old baseline
      // again next time instead of losing the change.
      await deps.db.insert(valueSnapshots).values({
        walletAddress: wallet,
        shownUsd: valuation.totals.shownValueUsd.toFixed(2),
        realUsd: valuation.totals.ifSoldNowUsd.toFixed(2),
        tokens: snapshotTokens(valuation.holdings),
        source: "worker",
        takenAt: now,
      });
    } catch (error) {
      deps.log("error", "watch-holdings: wallet failed", {
        wallet,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { wallets: all.length, fired };
}

export interface PushSender {
  send(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
  ): Promise<void>;
}

/** Error from the push service that means the subscription is gone for good. */
export const isGone = (error: unknown) => {
  const status = (error as { statusCode?: number }).statusCode;
  return status === 404 || status === 410;
};

/**
 * Delivers notifications from the last day that have not been pushed yet. Each one is
 * claimed before sending, so overlapping runs don't push it twice; when every device
 * failed for a passing reason (rate limit, server error) it is released for a retry.
 */
export async function sendPushes(deps: Pick<HoldingDeps, "db" | "log" | "now">, push: PushSender) {
  const now = deps.now?.() ?? new Date();
  const pending = await deps.db
    .select()
    .from(notifications)
    .where(
      and(
        isNull(notifications.pushedAt),
        gte(notifications.createdAt, new Date(now.getTime() - 24 * HOUR)),
      ),
    )
    .limit(500);
  if (pending.length === 0) return { sent: 0 };
  const walletsWithNews = [...new Set(pending.map((n) => n.walletAddress))];
  const subs = await deps.db
    .select()
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.walletAddress, walletsWithNews));
  let sent = 0;
  for (const n of pending) {
    const targets = subs.filter((s) => s.walletAddress === n.walletAddress);
    if (targets.length === 0) continue;
    const claimed = await deps.db
      .update(notifications)
      .set({ pushedAt: now })
      .where(and(eq(notifications.id, n.id), isNull(notifications.pushedAt)))
      .returning({ id: notifications.id });
    if (claimed.length === 0) continue;
    const mint = (n.data as { mint?: unknown } | null)?.mint;
    const payload = JSON.stringify({
      title: n.title,
      body: n.body,
      url: n.url ?? "/",
      // Per token, so an alert for one token doesn't replace another's on the lock screen.
      tag: typeof mint === "string" ? `${n.kind}:${mint}` : n.kind,
    });
    let delivered = 0;
    let retryable = 0;
    for (const s of targets) {
      try {
        await push.send(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
        );
        sent++;
        delivered++;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (isGone(error) || status === 400 || status === 403) {
          // Gone, or refused for good (bad keys, wrong VAPID key): stop sending to it.
          await deps.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, s.endpoint));
        } else {
          retryable++;
          deps.log("error", "push failed", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
    if (delivered === 0 && retryable > 0) {
      await deps.db.update(notifications).set({ pushedAt: null }).where(eq(notifications.id, n.id));
    }
  }
  return { sent };
}
