import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { batch, defaultSelected, isSelected, selectionTotals } from "./cleanup.ts";
import { priceResolutionLabel, rotateHoursToLocal } from "./report.ts";

const account = (
  address: string,
  kind: "empty" | "dead" | "low_value",
  rentLamports = 2_039_280,
  ifSoldNowUsd: number | null = null,
) => ({ address, kind, rentLamports, ifSoldNowUsd });

describe("selection", () => {
  it("starts only empty accounts selected: burning a token is always an explicit choice", () => {
    assert.equal(defaultSelected("empty"), true);
    assert.equal(defaultSelected("dead"), false);
    assert.equal(defaultSelected("low_value"), false);
  });

  it("lets the user's choice override the default", () => {
    const overrides = new Map([
      ["a", false],
      ["c", true],
    ]);
    assert.equal(isSelected(account("a", "empty"), overrides), false);
    assert.equal(isSelected(account("b", "dead"), overrides), false);
    assert.equal(isSelected(account("c", "low_value"), overrides), true);
  });

  it("totals rent in SOL and USD and what low-value burns give up", () => {
    const accounts = [
      account("a", "empty", 2_000_000),
      account("b", "dead", 1_000_000),
      account("c", "low_value", 500_000, 1.25),
      account("d", "low_value", 500_000, 3),
    ];
    const totals = selectionTotals(
      accounts,
      new Map([
        ["b", true],
        ["c", true],
      ]),
      150,
    );
    assert.equal(totals.count, 3);
    assert.equal(totals.rentLamports, 3_500_000);
    assert.equal(totals.rentSol, 0.0035);
    assert.ok(Math.abs((totals.rentUsd ?? 0) - 0.525) < 1e-9);
    assert.equal(totals.giveUpUsd, 1.25);
    assert.equal(totals.lowValueCount, 1);
  });

  it("has no USD total without a SOL price, and zero for nothing selected", () => {
    const totals = selectionTotals([account("a", "empty")], new Map([["a", false]]), null);
    assert.equal(totals.count, 0);
    assert.equal(totals.rentLamports, 0);
    assert.equal(totals.rentUsd, null);
  });
});

describe("batch", () => {
  it("splits into groups of at most the size, keeping order", () => {
    const items = Array.from({ length: 250 }, (_, i) => i);
    const groups = batch(items);
    assert.deepEqual(
      groups.map((g) => g.length),
      [100, 100, 50],
    );
    assert.deepEqual(groups.flat(), items);
  });

  it("handles empty input and exact multiples", () => {
    assert.deepEqual(batch([]), []);
    assert.equal(batch([1, 2, 3, 4], 2).length, 2);
  });

  it("rejects a size below 1", () => {
    assert.throws(() => batch([1], 0), RangeError);
  });
});

describe("rotateHoursToLocal", () => {
  const counts = Array.from({ length: 24 }, (_, i) => i);

  it("is the identity in UTC", () => {
    assert.deepEqual(rotateHoursToLocal(counts, 0), counts);
  });

  it("moves UTC hours west of UTC (New York, offset +300)", () => {
    const local = rotateHoursToLocal(counts, 300);
    assert.equal(local[9], 14);
    assert.equal(local[21], 2);
    assert.equal(local[0], 5);
  });

  it("moves UTC hours east of UTC (Tokyo, offset -540)", () => {
    const local = rotateHoursToLocal(counts, -540);
    assert.equal(local[5], 20);
    assert.equal(local[9], 0);
  });

  it("keeps the total and never drops a bucket, even in half-hour zones", () => {
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    for (const offset of [-330, -345, 210, 0, 480]) {
      const local = rotateHoursToLocal(counts, offset);
      assert.equal(local.length, 24);
      assert.equal(sum(local), sum(counts));
    }
  });

  it("treats missing hours as zero", () => {
    assert.deepEqual(rotateHoursToLocal([], 0), new Array(24).fill(0));
  });
});

describe("priceResolutionLabel", () => {
  it("names the candle", () => {
    assert.equal(priceResolutionLabel("5m"), "5-min candle");
    assert.equal(priceResolutionLabel("1h"), "1-hour candle");
  });
});
