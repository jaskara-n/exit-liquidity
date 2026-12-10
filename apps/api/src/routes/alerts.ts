/**
 * Alerts while holding: which alerts a wallet wants, the browser push endpoints to
 * send them to, and what was sent. The worker watches CoinGecko and writes the
 * notifications; it also sends the pushes (VAPID private key lives only there).
 */
import { alertSettings, notifications, pushSubscriptions } from "@exit-liquidity/db";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { RouteDeps } from "../app.ts";
import type { Sessions } from "../auth/session.ts";
import { isSolanaAddress } from "../lib/solana.ts";

const MAX_STOP_LOSSES = 50;

/**
 * Push services are public HTTPS hosts on the default port. IP literals and internal
 * names are refused here; the worker also refuses hosts that resolve to private
 * addresses before sending.
 */
export function isPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    host.includes(".") &&
    !/^[\d.]+$/.test(host) &&
    !host.startsWith("[") &&
    !/\.(local|internal|localhost|lan|home|corp|intranet)$/.test(host)
  );
}

const Subscription = z.object({
  endpoint: z.url().max(2_000).refine(isPushEndpoint, "Not a push service endpoint"),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});
const Unsubscribe = z.object({ endpoint: z.url().max(2_000) });
const Settings = z.object({
  liquidityPulled: z.boolean(),
  poolMoved: z.boolean(),
  poolMovePct: z.number().int().min(5).max(90),
  whaleSells: z.boolean(),
  whaleMinUsd: z.number().int().min(500).max(10_000_000),
  dailyDigest: z.boolean(),
  digestHourUtc: z.number().int().min(0).max(23),
  stopLosses: z
    .array(
      z.object({
        mint: z.string().refine(isSolanaAddress, "Not a Solana address"),
        symbol: z.string().min(1).max(32),
        belowUsd: z.number().positive().max(1e12),
      }),
    )
    .max(MAX_STOP_LOSSES),
});
const NotificationsQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

/** What a wallet gets before it saves its own settings. */
export const DEFAULT_ALERTS: z.infer<typeof Settings> = {
  liquidityPulled: true,
  poolMoved: true,
  poolMovePct: 25,
  whaleSells: true,
  whaleMinUsd: 5_000,
  dailyDigest: true,
  digestHourUtc: 13,
  stopLosses: [],
};

export const alertRoutes: FastifyPluginAsync<RouteDeps & { sessions: Sessions }> = async (
  app,
  { db, env, sessions },
) => {
  /** The VAPID public key browsers subscribe with; null when push is off on this server. */
  app.get("/push/public-key", async () => ({ publicKey: env.VAPID_PUBLIC_KEY || null }));

  app.register(async (me) => {
    me.addHook("preHandler", sessions.requireWallet);

    me.post("/me/push/subscriptions", async (request, reply) => {
      if (!env.VAPID_PUBLIC_KEY) {
        return reply
          .code(503)
          .send({ error: "push_disabled", message: "Push alerts are off on this server." });
      }
      const sub = Subscription.parse(request.body);
      // A device belongs to one wallet at a time: the latest sign-in takes it over.
      await db
        .insert(pushSubscriptions)
        .values({
          endpoint: sub.endpoint,
          walletAddress: request.wallet,
          p256dh: sub.keys.p256dh,
          auth: sub.keys.auth,
        })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: { walletAddress: request.wallet, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
        });
      // Watching starts with the defaults until the wallet saves its own.
      await db
        .insert(alertSettings)
        .values({ walletAddress: request.wallet })
        .onConflictDoNothing();
      return reply.code(201).send({ ok: true });
    });

    me.delete("/me/push/subscriptions", async (request, reply) => {
      const { endpoint } = Unsubscribe.parse(request.body);
      await db
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.endpoint, endpoint),
            eq(pushSubscriptions.walletAddress, request.wallet),
          ),
        );
      return reply.code(204).send();
    });

    me.get("/me/alerts", async (request) => {
      const [row] = await db
        .select()
        .from(alertSettings)
        .where(eq(alertSettings.walletAddress, request.wallet));
      if (!row) return DEFAULT_ALERTS;
      const { walletAddress: _w, updatedAt: _u, ...settings } = row;
      return settings;
    });

    me.put("/me/alerts", async (request) => {
      const settings = Settings.parse(request.body);
      await db
        .insert(alertSettings)
        .values({ walletAddress: request.wallet, ...settings, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: alertSettings.walletAddress,
          set: { ...settings, updatedAt: new Date() },
        });
      return settings;
    });

    me.get("/me/notifications", async (request) => {
      const { limit } = NotificationsQuery.parse(request.query);
      const rows = await db
        .select()
        .from(notifications)
        .where(eq(notifications.walletAddress, request.wallet))
        .orderBy(desc(notifications.createdAt))
        .limit(limit);
      return {
        items: rows.map((n) => ({
          id: n.id,
          kind: n.kind,
          title: n.title,
          body: n.body,
          url: n.url,
          createdAt: n.createdAt.toISOString(),
          pushedAt: n.pushedAt?.toISOString() ?? null,
        })),
      };
    });
  });
};
