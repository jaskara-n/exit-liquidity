import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  WEB_ORIGIN: z.url(),
  COINGECKO_API_KEY: z.string().min(1, "COINGECKO_API_KEY is required"),
  COINGECKO_API_PLAN: z.enum(["pro", "demo"]).default("pro"),
  SOLANA_RPC_URL: z.url(),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  /** Jupiter Swap API base URL; the keyless lite host by default. */
  JUPITER_API_URL: z.url().optional(),
  /** Optional key from portal.jup.ag, sent as x-api-key (needed for api.jup.ag). */
  JUPITER_API_KEY: z.string().optional(),
  /**
   * Public key of the worker's executor (it signs auto-mode sales). Auto mode is off
   * when unset. The secret key lives only in the worker's environment.
   */
  EXECUTOR_PUBLIC_KEY: z.string().optional(),
  /** exit-guard program address; defaults to the program's declare_id!. */
  EXIT_GUARD_PROGRAM_ID: z.string().optional(),
  /** Web Push (VAPID) public key browsers subscribe with; push alerts are off when unset. */
  VAPID_PUBLIC_KEY: z.string().optional(),
});

export type Env = z.infer<typeof Env>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = Env.safeParse(source);
  if (!result.success) {
    // Lists which variables are wrong without echoing their values.
    const problems = result.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n${problems.join("\n")}`);
  }
  return result.data;
}
