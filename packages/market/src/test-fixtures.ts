import type { Pool, TokenMarket } from "@exit-liquidity/coingecko";

export function pool(address: string, reserveUsd: number, extra: Partial<Pool> = {}): Pool {
  return {
    address,
    name: `${address} / SOL`,
    dex: "raydium",
    baseTokenAddress: "Mint",
    quoteTokenAddress: "So11111111111111111111111111111111111111112",
    baseTokenPriceUsd: 1,
    quoteTokenPriceUsd: 150,
    reserveUsd,
    feePct: null,
    volume24hUsd: null,
    volume1hUsd: null,
    priceChange24hPct: null,
    priceChange1hPct: null,
    transactions24h: null,
    transactions1h: null,
    lockedLiquidityPct: null,
    createdAt: null,
    ...extra,
  };
}

export function market(
  address: string,
  priceUsd: number | null,
  pools: Pool[],
  extra: Partial<TokenMarket> = {},
): TokenMarket {
  return {
    address,
    name: address,
    symbol: address.toUpperCase(),
    decimals: 6,
    imageUrl: null,
    coingeckoCoinId: null,
    priceUsd,
    fdvUsd: null,
    marketCapUsd: null,
    liquidityUsd: pools.reduce((s, p) => s + p.reserveUsd, 0),
    volume24hUsd: null,
    totalSupply: null,
    pools,
    ...extra,
  };
}
