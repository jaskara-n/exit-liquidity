/**
 * Explore: what selling a fixed amount returns in a token's pools right now, and how
 * different ways of exiting would have turned out during a token's past dumps.
 *
 * Backtests use real CoinGecko prices only. CoinGecko has no history of pool
 * liquidity, so they leave out price impact; the note returned with them says so.
 */
import type { Pool } from "@exit-liquidity/coingecko";

import { liquidPools, splitAcrossPools } from "./amm.ts";

/** What selling `sizeUsd` (at the current price) into a token's pools returns now. */
export function exitsAtSizes(mint: string, pools: readonly Pool[], sizesUsd: readonly number[]) {
  const liquid = liquidPools(mint, pools);
  return sizesUsd.map((sizeUsd) => {
    const returnsUsd = splitAcrossPools(sizeUsd, liquid).receiveUsd;
    return { sizeUsd, returnsUsd, lossPct: sizeUsd > 0 ? 1 - returnsUsd / sizeUsd : 0 };
  });
}

/** One OHLCV candle: [unix seconds, open, high, low, close, volume]. */
export type OhlcvCandle = [number, number, number, number, number, number];

export interface Dump {
  /** Candle indexes (oldest-first array) of the peak, the trough and the end of the window. */
  peak: number;
  trough: number;
  end: number;
  peakPrice: number;
  troughPrice: number;
  /** Fall from peak to trough, as a fraction (0.4 = −40%). */
  dropPct: number;
}

/**
 * The largest falls in a price series: for each candle, the lowest close within the
 * next `windowCandles`; the deepest non-overlapping ones of at least `minDrop` win.
 */
export function findDumps(
  candles: readonly OhlcvCandle[],
  opts: { minDrop?: number; windowCandles?: number; max?: number } = {},
): Dump[] {
  const minDrop = opts.minDrop ?? 0.2;
  const window = opts.windowCandles ?? 24;
  const max = opts.max ?? 5;
  const closes = candles.map((c) => c[4]);
  const options: Dump[] = [];
  for (let i = 0; i < closes.length - 1; i++) {
    const peakPrice = closes[i]!;
    if (!(peakPrice > 0)) continue;
    let trough = i;
    for (let j = i + 1; j <= Math.min(closes.length - 1, i + window); j++) {
      if (closes[j]! < closes[trough]!) trough = j;
    }
    const dropPct = 1 - closes[trough]! / peakPrice;
    if (trough === i || dropPct < minDrop) continue;
    const end = Math.min(closes.length - 1, i + window);
    options.push({ peak: i, trough, end, peakPrice, troughPrice: closes[trough]!, dropPct });
  }
  options.sort((a, b) => b.dropPct - a.dropPct || a.peak - b.peak);
  const chosen: Dump[] = [];
  for (const d of options) {
    if (chosen.length >= max) break;
    if (chosen.some((c) => d.peak <= c.end && c.peak <= d.end)) continue;
    chosen.push(d);
  }
  return chosen.sort((a, b) => b.peak - a.peak);
}

export interface StrategyResult {
  key: string;
  label: string;
  returnsUsd: number;
  /** Loss against the position's value at the peak (negative is a gain). */
  lossPct: number;
  /** Candle times (unix seconds) when it sold. */
  soldAt: number[];
}

/**
 * Ways out of `positionUsd` held at a dump's peak, each using only what could be seen
 * at the time (a fall from the peak), sold at real candle closes.
 */
export function backtestDump(
  candles: readonly OhlcvCandle[],
  dump: Dump,
  positionUsd: number,
): StrategyResult[] {
  const tokens = positionUsd / dump.peakPrice;
  const at = (i: number) => candles[i]!;
  const firstFall = (fall: number) => {
    for (let i = dump.peak + 1; i <= dump.end; i++) {
      if (at(i)[4] <= dump.peakPrice * (1 - fall)) return i;
    }
    return dump.end;
  };
  const result = (key: string, label: string, sells: { i: number; share: number }[]) => {
    const returnsUsd = sells.reduce((s, x) => s + tokens * x.share * at(x.i)[4], 0);
    return {
      key,
      label,
      returnsUsd,
      lossPct: 1 - returnsUsd / positionUsd,
      soldAt: sells.map((x) => at(x.i)[0]),
    };
  };
  const stop10 = firstFall(0.1);
  const stop25 = firstFall(0.25);
  const parts = Array.from({ length: 6 }, (_, k) => ({
    i: Math.min(dump.end, stop10 + k),
    share: 1 / 6,
  }));
  return [
    result("fall_10", "Sold all after a 10% fall", [{ i: stop10, share: 1 }]),
    result("fall_25", "Sold all after a 25% fall", [{ i: stop25, share: 1 }]),
    result("parts_after_10", "Sold in 6 hourly parts after a 10% fall", parts),
    result("bottom", "Sold at the lowest close", [{ i: dump.trough, share: 1 }]),
    result("held", "Held to the end of the window", [{ i: dump.end, share: 1 }]),
  ];
}
