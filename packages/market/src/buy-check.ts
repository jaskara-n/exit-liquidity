/**
 * Before buying: what a purchase would return if sold straight back, and the
 * largest purchase whose round trip stays within a chosen loss. Uses the same
 * pool model as exit options, including each pool's fee when CoinGecko reports it.
 */
import type { Pool } from "@exit-liquidity/coingecko";

import { splitAcrossPools } from "./amm.ts";

/**
 * Buy `amountUsd` across the pools now, then sell the tokens back once the price
 * has recovered. Buying is symmetric with selling in the constant-product model.
 */
export function roundTrip(
  amountUsd: number,
  pools: readonly Pool[],
): { tokensWorthUsd: number; returnUsd: number } {
  const tokensWorthUsd = Math.min(amountUsd, splitAcrossPools(amountUsd, pools).receiveUsd);
  const returnUsd = Math.min(tokensWorthUsd, splitAcrossPools(tokensWorthUsd, pools).receiveUsd);
  return { tokensWorthUsd, returnUsd };
}

/**
 * Largest purchase (USD) whose round trip loses at most `maxLoss` (0–1). Zero when
 * even a tiny purchase loses more (e.g. pool fees alone exceed the limit).
 */
export function safeBuySize(pools: readonly Pool[], maxLoss: number): number {
  const lossAt = (usd: number) => 1 - roundTrip(usd, pools).returnUsd / usd;
  if (pools.length === 0 || maxLoss <= 0 || lossAt(0.01) > maxLoss) return 0;
  let low = 0.01;
  let high = 1;
  while (lossAt(high) <= maxLoss && high < 1e13) high *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (lossAt(mid) <= maxLoss) low = mid;
    else high = mid;
  }
  return low;
}

/** Loss limits offered for the safe buy size. The user picks one. */
export const SAFE_SIZE_LOSSES = [0.01, 0.02, 0.05] as const;
