import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  liquidPools,
  maxSaleForImpactUsd,
  roundTripReturnUsd,
  safeBuySizeUsd,
  sellImpact,
  sellIntoDepth,
  splitAcrossPools,
} from "./amm.ts";
import { pool } from "./test-fixtures.ts";

const close = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

describe("constant-product sale estimates", () => {
  it("returns x*v/(x+v)", () => {
    close(sellIntoDepth(1_000, 9_000), 900);
    close(sellImpact(1_000, 9_000), 0.1);
    assert.equal(sellIntoDepth(1_000, 0), 0);
    assert.equal(sellImpact(1_000, 0), 1);
  });

  it("splitting across pools equals one pool with the combined depth", () => {
    const pools = [pool("A", 10_000), pool("B", 6_000), pool("C", 2_000)];
    const { receiveUsd, slices } = splitAcrossPools(3_000, pools);
    close(receiveUsd, sellIntoDepth(3_000, 9_000));
    assert.equal(slices.length, 3);
    close(
      slices.reduce((s, x) => s + x.share, 0),
      1,
    );
    assert.ok(receiveUsd > sellIntoDepth(3_000, 5_000), "split beats the deepest pool alone");
  });

  it("applies the pool fee when CoinGecko reports one", () => {
    const { receiveUsd } = splitAcrossPools(1_000, [pool("A", 18_000, { feePct: 0.25 })]);
    close(receiveUsd, 900 * 0.9975);
  });

  it("round trip pays price impact twice: A * X / (X + 2A)", () => {
    close(roundTripReturnUsd(1_000, 4_000), (1_000 * 4_000) / 6_000);
    // The safe size returns exactly 1 - maxLoss of what was put in.
    const size = safeBuySizeUsd(50_000, 0.02);
    close(roundTripReturnUsd(size, 50_000) / size, 0.98);
  });

  it("prefers pools paid out in SOL, USDC or USDT", () => {
    const sol = "So11111111111111111111111111111111111111112";
    const pools = [
      pool("vsSol", 1_000, { baseTokenAddress: "Mint", quoteTokenAddress: sol }),
      pool("vsMeme", 9_000, { baseTokenAddress: "Mint", quoteTokenAddress: "Meme" }),
      pool("empty", 0, { baseTokenAddress: "Mint", quoteTokenAddress: sol }),
    ];
    assert.deepEqual(
      liquidPools("Mint", pools).map((p) => p.address),
      ["vsSol"],
    );
    assert.deepEqual(
      liquidPools("Mint", [pools[1]!]).map((p) => p.address),
      ["vsMeme"],
      "falls back when no pool pays out in a liquid token",
    );
  });

  it("finds the largest sale under an impact limit", () => {
    const v = maxSaleForImpactUsd(10_000, 0.01);
    close(sellImpact(v, 10_000), 0.01);
  });
});
