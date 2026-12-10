/**
 * Auto mode rules shared by the API (plan start) and the worker (every part and watch run).
 */
import type { Pool } from "@exit-liquidity/coingecko";

import { liquidPools } from "./amm.ts";

/** A plan pauses when its token's pool liquidity falls more than this share below its start. */
export const LIQUIDITY_PAUSE_DROP = 0.3;

/** USD liquidity (CoinGecko `reserve_in_usd`) of the pools a sale of `mint` can use. */
export function saleLiquidityUsd(mint: string, pools: readonly Pool[]): number {
  return liquidPools(mint, pools).reduce((sum, p) => sum + Math.max(0, p.reserveUsd), 0);
}

/** Share of the starting liquidity that is gone (0 when it held or grew). */
export function liquidityDrop(baselineUsd: number, currentUsd: number): number {
  if (!(baselineUsd > 0)) return 0;
  return Math.max(0, (baselineUsd - Math.max(0, currentUsd)) / baselineUsd);
}

export function liquidityPulled(baselineUsd: number, currentUsd: number): boolean {
  return liquidityDrop(baselineUsd, currentUsd) > LIQUIDITY_PAUSE_DROP;
}
