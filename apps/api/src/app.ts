import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { CoinGeckoError, type CoinGeckoClient } from "@exit-liquidity/coingecko";
import type { Db } from "@exit-liquidity/db";
import type { AutoExitQueue, PricesQueue, Redis } from "@exit-liquidity/jobs";
import { createJupiterClient, JupiterError, type JupiterClient } from "@exit-liquidity/jupiter";
import Fastify from "fastify";
import { ZodError } from "zod";

import { createSessions } from "./auth/session.ts";
import type { Env } from "./env.ts";
import type { GuardCheck } from "./lib/guard.ts";
import { alertRoutes } from "./routes/alerts.ts";
import { authRoutes } from "./routes/auth.ts";
import { autoRoutes } from "./routes/auto.ts";
import { SolanaRpcError } from "./lib/solana.ts";
import { checkRoutes } from "./routes/check.ts";
import { cleanupRoutes } from "./routes/cleanup.ts";
import { exitRoutes } from "./routes/exit.ts";
import { healthRoutes } from "./routes/health.ts";
import { exploreRoutes } from "./routes/explore.ts";
import { holdingRoutes } from "./routes/holding.ts";
import { reportRoutes } from "./routes/report.ts";
import { tokenRoutes } from "./routes/tokens.ts";
import { txRoutes } from "./routes/tx.ts";
import { walletRoutes } from "./routes/wallets.ts";
import { watchlistRoutes } from "./routes/watchlist.ts";

export interface AppDeps {
  env: Env;
  db: Db;
  redis: Redis;
  pricesQueue: PricesQueue;
  /** Auto mode schedules sales here; auto mode is off without it. */
  autoQueue?: AutoExitQueue;
  coingecko: CoinGeckoClient;
  /** Confirms the exit-guard program is deployed on its cluster before plans are created. */
  guardCheck?: GuardCheck;
  /** Defaults to a client built from JUPITER_API_URL / JUPITER_API_KEY. */
  jupiter?: JupiterClient;
}

export type RouteDeps = AppDeps & { jupiter: JupiterClient };

export async function buildApp(appDeps: AppDeps) {
  const deps: RouteDeps = {
    ...appDeps,
    jupiter:
      appDeps.jupiter ??
      createJupiterClient({
        baseUrl: appDeps.env.JUPITER_API_URL,
        apiKey: appDeps.env.JUPITER_API_KEY,
      }),
  };
  const app = Fastify({
    logger: {
      level: deps.env.NODE_ENV === "test" ? "silent" : "info",
      redact: ["req.headers.cookie", "res.headers['set-cookie']"],
    },
    trustProxy: true,
  });

  // Methods are listed explicitly: @fastify/cors only allows the CORS-safelisted
  // GET/HEAD/POST by default, which would block DELETE /me/watchlist/:token.
  await app.register(cors, {
    origin: deps.env.WEB_ORIGIN,
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "DELETE"],
  });
  await app.register(cookie);
  // Public routes call CoinGecko, Jupiter and the RPC on the caller's behalf, so bound
  // each client's share of the upstream limits. In memory: one API instance.
  await app.register(rateLimit, {
    max: deps.env.NODE_ENV === "test" ? 10_000 : 120,
    timeWindow: "1 minute",
    allowList: (request) => request.url === "/health",
  });

  app.decorateRequest("wallet", "");

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      const first = error.issues[0];
      return reply.code(400).send({
        error: "bad_request",
        message: first ? `${first.path.join(".") || "request"}: ${first.message}` : "Bad request",
        issues: error.issues,
      });
    }
    if (error instanceof CoinGeckoError) {
      request.log.error({ status: error.status }, error.message);
      return reply
        .code(502)
        .send({ error: "upstream", message: "CoinGecko is unavailable. Try again shortly." });
    }
    if (error instanceof SolanaRpcError) {
      request.log.error(error.message);
      return reply
        .code(502)
        .send({ error: "upstream", message: "The Solana RPC is unavailable. Try again shortly." });
    }
    if (error instanceof JupiterError) {
      request.log.warn({ status: error.status, code: error.code }, error.message);
      const noRoute =
        error.code === "COULD_NOT_FIND_ANY_ROUTE" || error.code === "TOKEN_NOT_TRADABLE";
      return reply.code(noRoute || error.status === 422 ? 422 : 502).send({
        error: error.code ?? "jupiter",
        message: noRoute ? "Jupiter found no route to sell this token right now." : error.message,
      });
    }
    const e = error as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: e.code, message: e.message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "internal_error", message: "Something went wrong" });
  });

  const sessions = createSessions(deps.env.SESSION_SECRET, {
    secureCookie: deps.env.WEB_ORIGIN.startsWith("https://"),
  });

  await app.register(healthRoutes, deps);
  await app.register(authRoutes, { ...deps, sessions });
  await app.register(tokenRoutes, deps);
  await app.register(watchlistRoutes, { ...deps, sessions });
  await app.register(walletRoutes, deps);
  await app.register(exitRoutes, deps);
  await app.register(txRoutes, deps);
  await app.register(checkRoutes, deps);
  await app.register(autoRoutes, { ...deps, sessions });
  await app.register(holdingRoutes, { ...deps, sessions });
  await app.register(alertRoutes, { ...deps, sessions });
  await app.register(cleanupRoutes, deps);
  await app.register(reportRoutes, deps);
  await app.register(exploreRoutes, deps);

  return app;
}
