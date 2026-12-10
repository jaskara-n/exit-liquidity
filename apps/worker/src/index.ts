import { createCoinGeckoClient } from "@exit-liquidity/coingecko";
import { createDb } from "@exit-liquidity/db";
import {
  createPricesQueue,
  createRedis,
  PRICES_QUEUE,
  type PricesJobName,
  type PricesJobs,
} from "@exit-liquidity/jobs";
import { Worker } from "bullmq";

import { loadEnv } from "./env.ts";
import { snapshotPrices, watchedTokenAddresses } from "./jobs/snapshot-prices.ts";

const env = loadEnv();
const { db, close: closeDb } = createDb(env.DATABASE_URL, { max: 5 });
const connection = createRedis(env.REDIS_URL);
const coingecko = createCoinGeckoClient({
  apiKey: env.COINGECKO_API_KEY,
  plan: env.COINGECKO_API_PLAN,
});

// Idempotent: re-running on every start updates the schedule rather than adding a second one.
const queue = createPricesQueue(connection);
await queue.upsertJobScheduler(
  "snapshot-watchlists",
  { every: env.SNAPSHOT_INTERVAL_MINUTES * 60_000 },
  { name: "snapshot-watchlists", data: {} },
);

const worker = new Worker<PricesJobs[PricesJobName], number, PricesJobName>(
  PRICES_QUEUE,
  async (job) => {
    switch (job.name) {
      case "snapshot-token": {
        const { tokenAddress } = job.data as PricesJobs["snapshot-token"];
        return snapshotPrices({ db, coingecko }, [tokenAddress]);
      }
      case "snapshot-watchlists":
        return snapshotPrices({ db, coingecko }, await watchedTokenAddresses(db));
    }
  },
  { connection, concurrency: 2 },
);

worker.on("completed", (job, saved) => log("info", `${job.name} done`, { jobId: job.id, saved }));
worker.on("failed", (job, error) =>
  log("error", `${job?.name ?? "job"} failed`, { jobId: job?.id, error: error.message }),
);

log("info", "Worker started", {
  queue: PRICES_QUEUE,
  intervalMinutes: env.SNAPSHOT_INTERVAL_MINUTES,
});

async function shutdown(signal: string) {
  log("info", "Shutting down", { signal });
  await worker.close();
  await queue.close();
  connection.disconnect();
  await closeDb();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

function log(level: "info" | "error", msg: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ level, time: new Date().toISOString(), msg, ...fields });
  (level === "error" ? console.error : console.log)(line);
}
