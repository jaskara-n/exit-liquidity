import { createCoinGeckoClient } from "@exit-liquidity/coingecko";
import { createDb } from "@exit-liquidity/db";
import { createAutoExitQueue, createPricesQueue, createRedis } from "@exit-liquidity/jobs";

import { buildApp } from "./app.ts";
import { loadEnv } from "./env.ts";

const env = loadEnv();
const { db, close: closeDb } = createDb(env.DATABASE_URL);
const redis = createRedis(env.REDIS_URL);
const pricesQueue = createPricesQueue(redis);
const autoQueue = createAutoExitQueue(redis);
const coingecko = createCoinGeckoClient({
  apiKey: env.COINGECKO_API_KEY,
  plan: env.COINGECKO_API_PLAN,
});

const app = await buildApp({ env, db, redis, pricesQueue, autoQueue, coingecko });

async function shutdown(signal: string) {
  app.log.info({ signal }, "Shutting down");
  await app.close();
  await pricesQueue.close();
  await autoQueue.close();
  redis.disconnect();
  await closeDb();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ host: env.HOST, port: env.PORT });
