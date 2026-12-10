import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { roundTripReturnUsd, safeBuySizeUsd } from "./amm.ts";
import { roundTrip, safeBuySize } from "./buy-check.ts";
import { pool } from "./test-fixtures.ts";

const close = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) < eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);

describe("before buying", () => {
  const pools = [pool("A", 6_000), pool("B", 2_000)]; // depth 4,000

  it("matches the closed form without fees", () => {
    close(roundTrip(1_000, pools).returnUsd, roundTripReturnUsd(1_000, 4_000));
    close(safeBuySize(pools, 0.02), safeBuySizeUsd(4_000, 0.02));
  });

  it("puts in $1,000 and shows what comes back", () => {
    const { returnUsd } = roundTrip(1_000, pools);
    close(returnUsd, (1_000 * 4_000) / 6_000);
  });

  it("accounts for pool fees and returns 0 when fees alone exceed the limit", () => {
    const feePools = [pool("A", 8_000, { feePct: 1 })];
    assert.ok(roundTrip(100, feePools).returnUsd < roundTripReturnUsd(100, 4_000));
    assert.equal(safeBuySize(feePools, 0.01), 0);
    const size = safeBuySize(feePools, 0.05);
    close(1 - roundTrip(size, feePools).returnUsd / size, 0.05, 1e-4);
  });
});
