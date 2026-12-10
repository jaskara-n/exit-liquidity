import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import { CoinGeckoError, type CoinGeckoClient } from "@exit-liquidity/coingecko";
import type { Db } from "@exit-liquidity/db";
import type { PricesQueue, Redis } from "@exit-liquidity/jobs";
import Fastify from "fastify";
import { ZodError } from "zod";

import { createSessions } from "./auth/session.ts";
import type { Env } from "./env.ts";
import { authRoutes } from "./routes/auth.ts";
import { healthRoutes } from "./routes/health.ts";
import { tokenRoutes } from "./routes/tokens.ts";
import { SolanaRpcError } from "./lib/solana.ts";
import { walletRoutes } from "./routes/wallets.ts";
import { watchlistRoutes } from "./routes/watchlist.ts";

export interface AppDeps {
  env: Env;
  db: Db;
  redis: Redis;
  pricesQueue: PricesQueue;
  coingecko: CoinGeckoClient;
}

export async function buildApp(deps: AppDeps) {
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
    methods: ["GET", "HEAD", "POST", "DELETE"],
  });
  await app.register(cookie);

  app.decorateRequest("wallet", "");

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: "bad_request", issues: error.issues });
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

  return app;
}
