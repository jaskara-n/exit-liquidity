import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Pool } from "@exit-liquidity/coingecko";

import { backtestDump, exitsAtSizes, findDumps, type OhlcvCandle } from "./explore.ts";

const H = 3_600;
const series = (closes: number[]): OhlcvCandle[] =>
  closes.map((c, i) => [1_765_000_000 + i * H, c, c, c, c, 0]);

describe("explore", () => {
  it("prices a $1,000 and a $10,000 exit from pool depth", () => {
    const pool = {
      address: "p",
      name: "M / SOL",
      dex: null,
      baseTokenAddress: "M",
      quoteTokenAddress: "So11111111111111111111111111111111111111112",
      reserveUsd: 20_000,
      feePct: null,
    } as Pool;
    const [small, big] = exitsAtSizes("M", [pool], [1_000, 10_000]);
    // Depth $10,000: 10,000 × 1,000 / 11,000 = $909.09; 10,000 × 10,000 / 20,000 = $5,000.
    assert.ok(Math.abs(small!.returnsUsd - 909.0909) < 1e-3);
    assert.equal(big!.returnsUsd, 5_000);
    assert.equal(big!.lossPct, 0.5);
  });

  it("finds the deepest non-overlapping dumps", () => {
    const closes = [10, 10, 9, 6, 5, 7, 8, 8, 8, 8, 4, 8, 8];
    const dumps = findDumps(series(closes), { minDrop: 0.2, windowCandles: 4 });
    // 8 → 4 (−50%) at 9→10, and 10 → 5 (−50%) at 0/1→4; newest first.
    assert.equal(dumps.length, 2);
    assert.equal(dumps[0]!.trough, 10);
    assert.equal(dumps[1]!.peak, 0);
    assert.equal(dumps[1]!.trough, 4);
    assert.equal(dumps[1]!.dropPct, 0.5);
  });

  it("backtests exits at real closes", () => {
    const candles = series([10, 9.5, 8.9, 7, 5, 6, 6, 6]);
    const [dump] = findDumps(candles, { minDrop: 0.2, windowCandles: 7 });
    const results = Object.fromEntries(backtestDump(candles, dump!, 1_000).map((r) => [r.key, r]));
    // 100 tokens; first close ≤ 9 is 8.9, first ≤ 7.5 is 7, lowest is 5, end is 6.
    assert.ok(Math.abs(results.fall_10!.returnsUsd - 890) < 1e-9);
    assert.ok(Math.abs(results.fall_25!.returnsUsd - 700) < 1e-9);
    assert.ok(Math.abs(results.bottom!.returnsUsd - 500) < 1e-9);
    assert.ok(Math.abs(results.held!.returnsUsd - 600) < 1e-9);
    // Parts at 8.9, 7, 5, 6, 6, 6.
    assert.ok(Math.abs(results.parts_after_10!.returnsUsd - (100 / 6) * 38.9) < 1e-9);
    assert.equal(results.fall_10!.soldAt[0], candles[2]![0]);
  });
});
