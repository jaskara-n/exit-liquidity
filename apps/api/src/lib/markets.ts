import type { CoinGeckoClient, TokenMarket } from "@exit-liquidity/coingecko";
import type { Redis } from "@exit-liquidity/jobs";

/** CoinGecko on-chain data refreshes about every 30–60 seconds, so caching longer adds nothing. */
export const MARKET_TTL_SECONDS = 45;

const key = (mint: string) => `cg:market:${mint}`;

/**
 * Token markets (price + top pools) for many mints, one CoinGecko multi call per 30
 * uncached mints. Mints CoinGecko does not list are cached as null and omitted.
 */
export async function getMarkets(
  deps: { redis: Redis; coingecko: CoinGeckoClient },
  mints: readonly string[],
): Promise<Map<string, TokenMarket>> {
  const markets = new Map<string, TokenMarket>();
  if (mints.length === 0) return markets;

  const hits = await deps.redis.mget(...mints.map(key));
  const missing: string[] = [];
  mints.forEach((mint, i) => {
    const hit = hits[i];
    if (hit === null || hit === undefined) missing.push(mint);
    else if (hit !== "null") markets.set(mint, JSON.parse(hit) as TokenMarket);
  });

  if (missing.length > 0) {
    const fetched = await deps.coingecko.getTokenMarkets(missing);
    const pipeline = deps.redis.pipeline();
    for (const mint of missing) {
      const market = fetched.get(mint) ?? null;
      if (market) markets.set(mint, market);
      pipeline.set(key(mint), JSON.stringify(market), "EX", MARKET_TTL_SECONDS);
    }
    await pipeline.exec();
  }
  return markets;
}

export async function getMarket(
  deps: { redis: Redis; coingecko: CoinGeckoClient },
  mint: string,
): Promise<TokenMarket | null> {
  return (await getMarkets(deps, [mint])).get(mint) ?? null;
}
