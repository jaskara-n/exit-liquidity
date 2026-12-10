import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { market, pool } from "./test-fixtures.ts";
import { valueWallet } from "./valuation.ts";

describe("valueWallet", () => {
  it("values tracked tokens and leaves untracked ones out of totals", () => {
    const markets = new Map([
      ["deep", market("deep", 2, [pool("P1", 2_000_000)])],
      ["thin", market("thin", 0.5, [pool("P2", 1_000)])],
      ["nopools", market("nopools", 1, [])],
      ["noprice", market("noprice", null, [pool("P3", 5_000)])],
    ]);
    const result = valueWallet(
      [
        { mint: "deep", amount: 100 },
        { mint: "thin", amount: 2_000 },
        { mint: "nopools", amount: 10 },
        { mint: "noprice", amount: 10 },
        { mint: "unknown", amount: 42 },
      ],
      markets,
    );

    assert.deepEqual(result.untracked.sort(), ["noprice", "unknown"]);
    assert.equal(result.holdings.length, 3);

    const thin = result.holdings.find((h) => h.mint === "thin")!;
    assert.equal(thin.shownValueUsd, 1_000);
    assert.equal(thin.ifSoldNowUsd, (500 * 1_000) / 1_500);

    const noPools = result.holdings.find((h) => h.mint === "nopools")!;
    assert.equal(noPools.ifSoldNowUsd, 0);
    assert.equal(noPools.noLiquidity, true);

    assert.equal(result.totals.shownValueUsd, 200 + 1_000 + 10);
    assert.ok(result.totals.ifSoldNowUsd < result.totals.shownValueUsd);
    assert.equal(result.holdings[0]!.mint, "thin", "sorted by shown value");
  });
});
