import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { scaleSeries } from "./chart.ts";

const pad = { top: 10, right: 10, bottom: 10, left: 10 };

describe("scaleSeries", () => {
  it("needs two points", () => {
    assert.equal(scaleSeries([], 100, 100, pad), null);
    const one = [{ at: "2026-01-01T00:00:00Z", shownUsd: 1, realUsd: 1 }];
    assert.equal(scaleSeries(one, 100, 100, pad), null);
  });

  it("uses one Y scale and puts higher values higher up", () => {
    const g = scaleSeries(
      [
        { at: "2026-01-01T00:00:00Z", shownUsd: 100, realUsd: 50 },
        { at: "2026-01-03T00:00:00Z", shownUsd: 200, realUsd: 100 },
      ],
      120,
      110,
      pad,
    )!;
    assert.equal(g.min, 50);
    assert.equal(g.max, 200);
    assert.equal(g.shownPath, "M10 70 L110 10");
    assert.equal(g.realPath, "M10 100 L110 70");
  });

  it("sorts by time and survives flat data", () => {
    const g = scaleSeries(
      [
        { at: "2026-01-02T00:00:00Z", shownUsd: 5, realUsd: 5 },
        { at: "2026-01-01T00:00:00Z", shownUsd: 5, realUsd: 5 },
      ],
      100,
      100,
      pad,
    )!;
    assert.ok(g.min < 5 && g.max > 5);
    assert.ok(g.shownPath.startsWith("M10 "));
    assert.ok(!g.shownPath.includes("NaN"));
  });
});
