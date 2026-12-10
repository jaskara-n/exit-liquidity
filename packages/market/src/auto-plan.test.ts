import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { liquidityDrop, liquidityPulled, saleLiquidityUsd } from "./auto-plan.ts";
import { pool } from "./test-fixtures.ts";

const MINT = "Mint1111111111111111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";

describe("auto plan liquidity rule", () => {
  it("measures the drop from the plan's starting liquidity", () => {
    assert.equal(liquidityDrop(100_000, 70_000), 0.3);
    assert.equal(liquidityDrop(100_000, 120_000), 0);
    assert.equal(liquidityDrop(0, 50), 0);
  });

  it("pauses only above a 30% drop", () => {
    assert.equal(liquidityPulled(100_000, 70_000), false);
    assert.equal(liquidityPulled(100_000, 69_999), true);
    assert.equal(liquidityPulled(100_000, 0), true);
  });

  it("counts the pools a sale can use", () => {
    const pools = [
      pool("a", 60_000, { baseTokenAddress: MINT, quoteTokenAddress: SOL }),
      pool("b", 40_000, { baseTokenAddress: MINT, quoteTokenAddress: "Other" }),
    ];
    assert.equal(saleLiquidityUsd(MINT, pools), 60_000);
  });
});
