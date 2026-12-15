import { SOLANA_NETWORKS } from "@exit-liquidity/solana";
import { z } from "zod";

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  COINGECKO_API_KEY: z.string().min(1, "COINGECKO_API_KEY is required"),
  COINGECKO_API_PLAN: z.enum(["pro", "demo"]).default("pro"),
  SNAPSHOT_INTERVAL_MINUTES: z.coerce.number().int().positive().default(5),
  /** The app's cluster (e.g. mainnet-beta) and its RPC: balances for alerts. */
  SOLANA_NETWORK: z.enum(SOLANA_NETWORKS),
  SOLANA_RPC_URL: z.url().optional(),
  JUPITER_API_URL: z.url().optional(),
  JUPITER_API_KEY: z.string().optional(),
  /**
   * The executor's secret key as a JSON array of 64 numbers (solana-keygen's file
   * format). It signs auto-mode sales and pays their network fees; it can never take
   * tokens anywhere the exit-guard program does not allow. Auto mode is off when unset.
   */
  EXECUTOR_SECRET_KEY: z.string().optional(),
  /**
   * The exit-guard program's cluster, RPC and address. Auto mode sends part sales here and is
   * off when EXIT_GUARD_PROGRAM_ID is empty. Cluster and RPC default to the app's.
   */
  EXIT_GUARD_NETWORK: z.enum(SOLANA_NETWORKS).optional(),
  EXIT_GUARD_RPC_URL: z.url().optional(),
  EXIT_GUARD_PROGRAM_ID: z.string().optional(),
  /**
   * Where parts are swapped: "jupiter" (mainnet) or "orca" (an Orca Whirlpool splash pool
   * for the pair on Orca's devnet deployment, since Jupiter doesn't serve devnet).
   */
  EXIT_GUARD_SWAP: z.enum(["jupiter", "orca"]).default("jupiter"),
  /** Token parts are sold into on the guard's cluster; USDC when empty. */
  EXIT_GUARD_OUTPUT_MINT: z.string().optional(),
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
