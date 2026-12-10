/**
 * Ways to exit a position, each with a dollar estimate from CoinGecko pool data.
 * Options are listed in a fixed order and never ranked or recommended: the user picks.
 */
import type { Pool } from "@exit-liquidity/coingecko";

import {
  maxSaleForImpactUsd,
  poolDepthUsd,
  splitAcrossPools,
  totalDepthUsd,
  type PoolSlice,
} from "./amm.ts";

export type ExitOptionKind = "dump" | "split" | "over-time" | "slice";

export interface ExitPart {
  index: number;
  tokens: number;
  /** Hours after the start when this part is sold. */
  afterHours: number;
  receiveUsd: number;
}

export interface ExitOption {
  id: string;
  kind: ExitOptionKind;
  title: string;
  summary: string;
  /** Tokens sold by this option (the "slice" option sells only part of the position). */
  sellTokens: number;
  receiveUsd: number;
  /** receiveUsd − dump now's receiveUsd, for the same tokens sold. */
  vsDumpUsd: number;
  parts: ExitPart[];
  durationHours: number;
  slices: PoolSlice[];
}

export interface ExitAnalysis {
  amount: number;
  priceUsd: number;
  shownValueUsd: number;
  /** All tokens sold at once into the deepest pool: the usual one-click sell. */
  dumpNow: ExitOption;
  options: ExitOption[];
  /** Net USD buying per hour across the pools (24h average), used for refill timing. */
  buyFlowUsdPerHour: number;
  poolsUsed: number;
}

/** Parts used by the "sell over time" options. */
export const OVER_TIME_PARTS = [4, 12] as const;
/** Price impact limit for the "small slice now" option. */
export const SLICE_MAX_IMPACT = 0.01;

/**
 * Average USD of buys per hour over the last 24h across pools. Buy volume is
 * estimated as volume × the share of buy transactions when CoinGecko reports counts.
 */
export function buyFlowUsdPerHour(pools: readonly Pool[]): number {
  let total = 0;
  for (const p of pools) {
    if (!p.volume24hUsd) continue;
    const t = p.transactions24h;
    const buyShare = t && t.buys + t.sells > 0 ? t.buys / (t.buys + t.sells) : 0.5;
    total += p.volume24hUsd * buyShare;
  }
  return total / 24;
}

export function analyseExit(input: {
  amount: number;
  priceUsd: number;
  pools: readonly Pool[];
}): ExitAnalysis | null {
  const pools = [...input.pools]
    .filter((p) => poolDepthUsd(p) > 0)
    .sort((a, b) => b.reserveUsd - a.reserveUsd);
  const deepest = pools[0];
  if (!deepest || input.amount <= 0 || input.priceUsd <= 0) return null;

  const value = input.amount * input.priceUsd;
  const flow = buyFlowUsdPerHour(pools);

  const dumpReceive = Math.min(value, splitAcrossPools(value, [deepest]).receiveUsd);
  const dumpNow: ExitOption = {
    id: "dump-now",
    kind: "dump",
    title: "Dump now",
    summary: `Sell everything at once in the deepest pool (${deepest.name}).`,
    sellTokens: input.amount,
    receiveUsd: dumpReceive,
    vsDumpUsd: 0,
    parts: [{ index: 0, tokens: input.amount, afterHours: 0, receiveUsd: dumpReceive }],
    durationHours: 0,
    slices: splitAcrossPools(value, [deepest]).slices,
  };

  const options: ExitOption[] = [];

  if (pools.length > 1) {
    const split = splitAcrossPools(value, pools);
    options.push({
      id: "split-pools",
      kind: "split",
      title: `Split across ${pools.length} pools now`,
      summary: "Sell everything now, divided between pools in proportion to their liquidity.",
      sellTokens: input.amount,
      receiveUsd: Math.min(value, split.receiveUsd),
      vsDumpUsd: Math.min(value, split.receiveUsd) - dumpReceive,
      parts: [{ index: 0, tokens: input.amount, afterHours: 0, receiveUsd: split.receiveUsd }],
      durationHours: 0,
      slices: split.slices,
    });
  }

  if (flow > 0) {
    for (const count of OVER_TIME_PARTS) {
      const partValue = value / count;
      const partReceive = Math.min(partValue, splitAcrossPools(partValue, pools).receiveUsd);
      // Wait until buyers have put back about one part's worth before selling the next.
      const spacingHours = partValue / flow;
      const parts = Array.from({ length: count }, (_, i) => ({
        index: i,
        tokens: input.amount / count,
        afterHours: i * spacingHours,
        receiveUsd: partReceive,
      }));
      const receiveUsd = partReceive * count;
      options.push({
        id: `over-time-${count}`,
        kind: "over-time",
        title: `Sell in ${count} parts as pools refill`,
        summary: `One part about every ${formatHours(spacingHours)}, based on the last 24h of buying in these pools.`,
        sellTokens: input.amount,
        receiveUsd,
        vsDumpUsd: receiveUsd - dumpReceive,
        parts,
        durationHours: (count - 1) * spacingHours,
        slices: splitAcrossPools(partValue, pools).slices,
      });
    }
  }

  const sliceValue = maxSaleForImpactUsd(totalDepthUsd(pools), SLICE_MAX_IMPACT);
  if (sliceValue > 0 && sliceValue < value * 0.95) {
    const tokens = sliceValue / input.priceUsd;
    const receiveUsd = Math.min(sliceValue, splitAcrossPools(sliceValue, pools).receiveUsd);
    const dumpSame = Math.min(sliceValue, splitAcrossPools(sliceValue, [deepest]).receiveUsd);
    options.push({
      id: "slice-now",
      kind: "slice",
      title: "Sell a small slice now",
      summary: `Sell only what moves the price about ${SLICE_MAX_IMPACT * 100}% and keep ${((1 - sliceValue / value) * 100).toFixed(0)}% of the tokens.`,
      sellTokens: tokens,
      receiveUsd,
      vsDumpUsd: receiveUsd - dumpSame,
      parts: [{ index: 0, tokens, afterHours: 0, receiveUsd }],
      durationHours: 0,
      slices: splitAcrossPools(sliceValue, pools).slices,
    });
  }

  return {
    amount: input.amount,
    priceUsd: input.priceUsd,
    shownValueUsd: value,
    dumpNow,
    options,
    buyFlowUsdPerHour: flow,
    poolsUsed: pools.length,
  };
}

function formatHours(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round(hours / 24)} days`;
}
