import { Queue } from "bullmq";
import { Redis } from "ioredis";

export type { Redis };

export const PRICES_QUEUE = "token-prices";

/**
 * Job name to payload. `snapshot-token` runs when a wallet adds a token;
 * `snapshot-watchlists` is the worker's repeating job over every watched token.
 */
export interface PricesJobs {
  "snapshot-token": { tokenAddress: string };
  "snapshot-watchlists": Record<string, never>;
  /** Values every wallet with alerts on and writes its alerts (CoinGecko, no webhooks). */
  "watch-holdings": Record<string, never>;
  /** Delivers new notifications by Web Push. */
  "send-pushes": Record<string, never>;
}

export type PricesJobName = keyof PricesJobs;

/** BullMQ workers need `maxRetriesPerRequest: null` so blocking commands are never cut short. */
export function createRedis(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null });
}

export function createPricesQueue(connection: Redis) {
  return new Queue<PricesJobs[PricesJobName], void, PricesJobName>(PRICES_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { count: 1_000 },
      removeOnFail: { count: 5_000 },
    },
  });
}

export type PricesQueue = ReturnType<typeof createPricesQueue>;

export const AUTO_EXIT_QUEUE = "auto-exit";

/**
 * `execute-part` sells one part of an auto plan; the API schedules one delayed job
 * per part (see `partJobId`). `watch-plans` is the worker's repeating
 * check of every active plan's pool liquidity and expiry.
 */
export interface AutoExitJobs {
  "execute-part": { planId: string; partIndex: number };
  "watch-plans": Record<string, never>;
}

export type AutoExitJobName = keyof AutoExitJobs;

export function createAutoExitQueue(connection: Redis) {
  return new Queue<AutoExitJobs[AutoExitJobName], void, AutoExitJobName>(AUTO_EXIT_QUEUE, {
    connection,
    defaultJobOptions: {
      // Sales are retried by the worker's own rescheduling, never blindly by BullMQ.
      attempts: 1,
      removeOnComplete: { count: 5_000 },
      removeOnFail: { count: 5_000 },
    },
  });
}

export type AutoExitQueue = ReturnType<typeof createAutoExitQueue>;

/** BullMQ custom job ids may not contain ":". */
export const partJobId = (planId: string, partIndex: number, attempt = 0) =>
  `part_${planId}_${partIndex}_${attempt}`;
