import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  dueTimes,
  lamportsToSol,
  minOutRaw,
  parseHours,
  parsePrice,
  splitRaw,
} from "./auto-plan.ts";

describe("auto plan drafting", () => {
  it("splits a raw size equally with the remainder on the last part", () => {
    assert.deepEqual(splitRaw("10", 3), ["3", "3", "4"]);
    assert.deepEqual(splitRaw("12", 4), ["3", "3", "3", "3"]);
    assert.deepEqual(splitRaw("5", 1), ["5"]);
    assert.deepEqual(splitRaw("123456789012345678901", 2), [
      "61728394506172839450",
      "61728394506172839451",
    ]);
  });

  it("reads lowest prices as positive decimal strings", () => {
    assert.equal(parsePrice("0.0012"), "0.0012");
    assert.equal(parsePrice("0,5"), "0.5");
    assert.equal(parsePrice(".50"), "0.5");
    assert.equal(parsePrice("007"), "7");
    assert.equal(parsePrice("0"), null);
    assert.equal(parsePrice("0.000"), null);
    assert.equal(parsePrice("1,000.5"), null);
    assert.equal(parsePrice("abc"), null);
    assert.equal(parsePrice(""), null);
  });

  it("computes the minimum USDC out, rounded up", () => {
    // 2.5 tokens (6 decimals) at 0.4 USDC = 1 USDC.
    assert.equal(minOutRaw("2500000", 6, "0.4", 6), "1000000");
    // 1 raw unit of a 9-decimal token at 1 USDC is a fraction of a raw USDC: rounds up to 1.
    assert.equal(minOutRaw("1", 9, "1", 6), "1");
    // 1000 tokens (9 decimals) at 0.000123 USDC = 0.123 USDC.
    assert.equal(minOutRaw("1000000000000", 9, "0.000123", 6), "123000");
  });

  it("spaces due times and converts lamports", () => {
    assert.deepEqual(dueTimes(1000, 2, 3), [1000, 1000 + 7_200_000, 1000 + 14_400_000]);
    assert.equal(parseHours("1,5"), 1.5);
    assert.equal(parseHours("0"), null);
    assert.equal(parseHours(""), null);
    assert.equal(lamportsToSol(2_039_280), "0.002039");
  });
});
