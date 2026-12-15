import { createCoinGeckoClient } from "@exit-liquidity/coingecko";
import { createDb } from "@exit-liquidity/db";
import {
  AUTO_EXIT_QUEUE,
  createAutoExitQueue,
  createPricesQueue,
  createRedis,
  PRICES_QUEUE,
  type AutoExitJobName,
  type AutoExitJobs,
  type PricesJobName,
  type PricesJobs,
} from "@exit-liquidity/jobs";
import { createJupiterClient } from "@exit-liquidity/jupiter";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { Worker } from "bullmq";
import webpush from "web-push";

import { loadEnv, parseSecretKey } from "./env.ts";
import { executePart, watchPlans, type AutoDeps } from "./jobs/auto-exit.ts";
import { orcaSwap } from "./jobs/swap.ts";
import { sendPushes, watchHoldings, type PushSender } from "./jobs/holding-alerts.ts";
import { snapshotPrices, watchedTokenAddresses } from "./jobs/snapshot-prices.ts";
import { assertPublicEndpoint } from "./push-target.ts";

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

// Alerts while holding: needs an RPC for balances; pushes need the VAPID keys.
const push: PushSender | null =
  env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? (() => {
        webpush.setVapidDetails(
          env.VAPID_SUBJECT || "mailto:alerts@example.invalid",
          env.VAPID_PUBLIC_KEY,
          env.VAPID_PRIVATE_KEY,
        );
        return {
          async send(subscription, payload) {
            await assertPublicEndpoint(subscription.endpoint);
            // A hanging endpoint must not stall the whole sequential run.
            await webpush.sendNotification(subscription, payload, { TTL: 3_600, timeout: 10_000 });
          },
        };
      })()
    : null;
if (env.SOLANA_RPC_URL) {
  await queue.upsertJobScheduler(
    "watch-holdings",
    { every: env.HOLDING_WATCH_INTERVAL_MINUTES * 60_000 },
    { name: "watch-holdings", data: {} },
  );
}
if (push) {
  await queue.upsertJobScheduler(
    "send-pushes",
    { every: 60_000 },
    { name: "send-pushes", data: {} },
  );
}
log("info", "Alerts", { watching: Boolean(env.SOLANA_RPC_URL), push: Boolean(push) });

const worker = new Worker<PricesJobs[PricesJobName], unknown, PricesJobName>(
  PRICES_QUEUE,
  async (job) => {
    switch (job.name) {
      case "snapshot-token": {
        const { tokenAddress } = job.data as PricesJobs["snapshot-token"];
        return snapshotPrices({ db, coingecko }, [tokenAddress]);
      }
      case "snapshot-watchlists":
        return snapshotPrices({ db, coingecko }, await watchedTokenAddresses(db));
      case "watch-holdings":
        if (!env.SOLANA_RPC_URL) return null;
        return watchHoldings({ db, coingecko, rpcUrl: env.SOLANA_RPC_URL, log });
      case "send-pushes":
        return push ? sendPushes({ db, log }, push) : null;
    }
  },
  { connection, concurrency: 2 },
);

worker.on("completed", (job, saved) => log("info", `${job.name} done`, { jobId: job.id, saved }));
worker.on("failed", (job, error) =>
  log("error", `${job?.name ?? "job"} failed`, { jobId: job?.id, error: error.message }),
);

// Auto mode: only when the executor key and the exit-guard program are configured. Sales go
// to the guard's cluster (EXIT_GUARD_NETWORK / EXIT_GUARD_RPC_URL), which can differ from the app's.
const autoQueue = createAutoExitQueue(connection);
type AutoWorker = Worker<AutoExitJobs[AutoExitJobName], unknown, AutoExitJobName>;
let autoWorker: AutoWorker | null = null;
const guardRpcUrl = env.EXIT_GUARD_RPC_URL ?? env.SOLANA_RPC_URL;
const guardNetwork = env.EXIT_GUARD_NETWORK ?? env.SOLANA_NETWORK;
if (env.EXECUTOR_SECRET_KEY && guardRpcUrl && env.EXIT_GUARD_PROGRAM_ID) {
  const deps: AutoDeps = {
    db,
    coingecko,
    jupiter: createJupiterClient({ baseUrl: env.JUPITER_API_URL, apiKey: env.JUPITER_API_KEY }),
    swap:
      env.EXIT_GUARD_SWAP === "orca" ? orcaSwap({ rpcUrl: guardRpcUrl, label: "Orca" }) : undefined,
    connection: new Connection(guardRpcUrl, "confirmed"),
    executor: Keypair.fromSecretKey(parseSecretKey(env.EXECUTOR_SECRET_KEY)),
    programId: new PublicKey(env.EXIT_GUARD_PROGRAM_ID),
    queue: autoQueue,
    log,
  };
  await autoQueue.upsertJobScheduler(
    "watch-plans",
    { every: env.AUTO_WATCH_INTERVAL_MINUTES * 60_000 },
    { name: "watch-plans", data: {} },
  );
  const w: AutoWorker = new Worker<AutoExitJobs[AutoExitJobName], unknown, AutoExitJobName>(
    AUTO_EXIT_QUEUE,
    async (job) => {
      switch (job.name) {
        case "execute-part": {
          const { planId, partIndex } = job.data as AutoExitJobs["execute-part"];
          return executePart(deps, planId, partIndex);
        }
        case "watch-plans":
          return watchPlans(deps);
      }
    },
    // One sale at a time: the executor pays every fee from one balance.
    { connection, concurrency: 1, lockDuration: 180_000 },
  );
  autoWorker = w;
  w.on("completed", (job, result) => log("info", `${job.name} done`, { jobId: job.id, result }));
  w.on("failed", (job, error) =>
    log("error", `${job?.name ?? "job"} failed`, { jobId: job?.id, error: error.message }),
  );
  log("info", "Auto mode on", {
    executor: deps.executor.publicKey.toBase58(),
    network: guardNetwork,
    swap: env.EXIT_GUARD_SWAP,
    programId: env.EXIT_GUARD_PROGRAM_ID,
  });
} else {
  log("info", "Auto mode off: EXECUTOR_SECRET_KEY, EXIT_GUARD_PROGRAM_ID or an RPC is not set");
}

log("info", "Worker started", {
  queue: PRICES_QUEUE,
  intervalMinutes: env.SNAPSHOT_INTERVAL_MINUTES,
});

async function shutdown(signal: string) {
  log("info", "Shutting down", { signal });
  await worker.close();
  await autoWorker?.close();
  await queue.close();
  await autoQueue.close();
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
