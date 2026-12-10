import type { Redis } from "@exit-liquidity/jobs";

/** Read-through Redis cache for JSON values. `null` results are cached too (e.g. untracked tokens). */
export async function cached<T>(
  redis: Redis,
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
): Promise<T> {
  const hit = await redis.get(key);
  if (hit !== null) return JSON.parse(hit) as T;
  const value = await load();
  await redis.set(key, JSON.stringify(value ?? null), "EX", ttlSeconds);
  return value;
}
