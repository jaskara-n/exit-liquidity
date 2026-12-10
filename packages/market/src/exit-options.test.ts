import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { sellIntoDepth } from "./amm.ts";
import { analyseExit, buyFlowUsdPerHour } from "./exit-options.ts";
import { pool } from "./test-fixtures.ts";

describe("analyseExit", () => {
  const pools = [
    pool("deep", 20_000, {
      volume24hUsd: 48_000,
      transactions24h: { buys: 75, sells: 25, buyers: null, sellers: null },
    }),
    pool("second", 10_000, { volume24hUsd: 24_000 }),
  ];

  it("compares every option with dumping into the deepest pool", () => {
    const a = analyseExit({ amount: 5_000, priceUsd: 1, pools })!;
    assert.equal(a.shownValueUsd, 5_000);
    assert.equal(a.dumpNow.receiveUsd, sellIntoDepth(5_000, 10_000));

    const split = a.options.find((o) => o.id === "split-pools")!;
    assert.equal(split.receiveUsd, sellIntoDepth(5_000, 15_000));
    assert.ok(split.vsDumpUsd > 0);

    const four = a.options.find((o) => o.id === "over-time-4")!;
    assert.equal(four.parts.length, 4);
    assert.ok(four.receiveUsd > split.receiveUsd, "smaller parts lose less to impact");
    // 1,250 per part, buy flow = (48,000 × 0.75 + 24,000 × 0.5) / 24 = 2,000/h.
    assert.equal(a.buyFlowUsdPerHour, 2_000);
    assert.equal(four.parts[1]!.afterHours, 1_250 / 2_000);
    assert.equal(four.durationHours, 3 * (1_250 / 2_000));

    const slice = a.options.find((o) => o.id === "slice-now")!;
    assert.ok(slice.sellTokens < 5_000);
  });

  it("has no split option with one pool and no timed options without volume", () => {
    const a = analyseExit({ amount: 100, priceUsd: 1, pools: [pool("only", 1_000)] })!;
    assert.deepEqual(
      a.options.map((o) => o.kind),
      ["slice"],
    );
  });

  it("returns null without liquidity", () => {
    assert.equal(analyseExit({ amount: 100, priceUsd: 1, pools: [] }), null);
    assert.equal(buyFlowUsdPerHour([]), 0);
  });
});
