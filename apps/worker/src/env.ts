import { z } from "zod";

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  COINGECKO_API_KEY: z.string().min(1, "COINGECKO_API_KEY is required"),
  COINGECKO_API_PLAN: z.enum(["pro", "demo"]).default("pro"),
  SNAPSHOT_INTERVAL_MINUTES: z.coerce.number().int().positive().default(5),
  /** Needed for auto mode (it sends the sales). */
  SOLANA_RPC_URL: z.url().optional(),
  JUPITER_API_URL: z.url().optional(),
  JUPITER_API_KEY: z.string().optional(),
  /**
   * The executor's secret key as a JSON array of 64 numbers (solana-keygen's file
   * format). It signs auto-mode sales and pays their network fees; it can never take
   * tokens anywhere the exit-guard program does not allow. Auto mode is off when unset.
   */
  EXECUTOR_SECRET_KEY: z.string().optional(),
  EXIT_GUARD_PROGRAM_ID: z.string().optional(),
  /** How often active plans are checked for pulled liquidity and expiry. */
  AUTO_WATCH_INTERVAL_MINUTES: z.coerce.number().int().positive().default(5),
  /** How often wallets with alerts on are checked. */
  HOLDING_WATCH_INTERVAL_MINUTES: z.coerce.number().int().positive().default(15),
  /** Web Push (VAPID) keys; push is off when unset. Generate with: npx web-push generate-vapid-keys */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  /** Contact for push services, e.g. mailto:you@example.com or your site URL. */
  VAPID_SUBJECT: z.string().optional(),
});

export type Env = z.infer<typeof Env>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = Env.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n${problems.join("\n")}`);
  }
  return result.data;
}

/** Parses EXECUTOR_SECRET_KEY without ever echoing it. */
export function parseSecretKey(value: string): Uint8Array {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("EXECUTOR_SECRET_KEY must be a JSON array of 64 numbers");
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 64 ||
    !parsed.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
  ) {
    throw new Error("EXECUTOR_SECRET_KEY must be a JSON array of 64 numbers");
  }
  return Uint8Array.from(parsed as number[]);
}
