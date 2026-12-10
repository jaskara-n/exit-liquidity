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
