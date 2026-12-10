import type { CoinGeckoClient } from "@exit-liquidity/coingecko";
import { tokenPriceSnapshots, watchlistItems, type Db } from "@exit-liquidity/db";

/** Records the current CoinGecko USD price for each token. Returns how many were saved. */
export async function snapshotPrices(
  deps: { db: Db; coingecko: CoinGeckoClient },
  tokenAddresses: readonly string[],
): Promise<number> {
  if (tokenAddresses.length === 0) return 0;

  const prices = await deps.coingecko.getSolanaTokenPrices(tokenAddresses);
  if (prices.size === 0) return 0;

  await deps.db
    .insert(tokenPriceSnapshots)
    .values(
      [...prices].map(([tokenAddress, price]) => ({ tokenAddress, priceUsd: String(price) })),
    );
  return prices.size;
}

export async function watchedTokenAddresses(db: Db): Promise<string[]> {
  const rows = await db
    .selectDistinct({ tokenAddress: watchlistItems.tokenAddress })
    .from(watchlistItems);
  return rows.map((r) => r.tokenAddress);
}
