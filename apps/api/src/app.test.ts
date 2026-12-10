import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildApp, type AppDeps } from "./app.ts";
import type { Env } from "./env.ts";

const env: Env = {
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: 0,
  DATABASE_URL: "postgres://unused",
  REDIS_URL: "redis://unused",
  WEB_ORIGIN: "http://localhost:3000",
  COINGECKO_API_KEY: "test-key",
  COINGECKO_API_PLAN: "demo",
  SOLANA_RPC_URL: "http://localhost:8899",
  SESSION_SECRET: "x".repeat(32),
};

// CORS preflights and the session guard never reach the database, queue or CoinGecko.
const unused = {} as never;
const deps: AppDeps = { env, db: unused, redis: unused, pricesQueue: unused, coingecko: unused };

describe("api app", () => {
  it("lets the web origin send credentialed DELETE requests", async () => {
    const app = await buildApp(deps);
    const response = await app.inject({
      method: "OPTIONS",
      url: "/me/watchlist/So11111111111111111111111111111111111111112",
      headers: { origin: env.WEB_ORIGIN, "access-control-request-method": "DELETE" },
    });

    assert.equal(response.statusCode, 204);
    assert.equal(response.headers["access-control-allow-origin"], env.WEB_ORIGIN);
    assert.equal(response.headers["access-control-allow-credentials"], "true");
    assert.match(String(response.headers["access-control-allow-methods"]), /\bDELETE\b/);
    await app.close();
  });

  it("rejects watchlist requests without a wallet session", async () => {
    const app = await buildApp(deps);
    const response = await app.inject({ method: "GET", url: "/me/watchlist" });

    assert.equal(response.statusCode, 401);
    await app.close();
  });
});
