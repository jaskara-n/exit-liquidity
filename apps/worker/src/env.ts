import { z } from "zod";

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  COINGECKO_API_KEY: z.string().min(1, "COINGECKO_API_KEY is required"),
  COINGECKO_API_PLAN: z.enum(["pro", "demo"]).default("pro"),
  SNAPSHOT_INTERVAL_MINUTES: z.coerce.number().int().positive().default(5),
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
