import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { RealValue } from "./api.ts";
import { cardDescription, walletCard } from "./share-card.ts";

describe("wallet card figures", () => {
  const value = {
    totals: { shownValueUsd: 4200, ifSoldNowUsd: 2950, gapUsd: 1250, gapPct: 0.2976 },
  } as RealValue;
  it("carries the real totals and describes them", () => {
    const c = walletCard("So11111111111111111111111111111111111111112", value, null, "u");
    assert.deepEqual(c.figures, { shownUsd: 4200, ifSoldUsd: 2950 });
    const d = cardDescription(c);
    assert.match(d, /\$4,200\.00 shown/);
    assert.match(d, /\$2,950\.00 if you sold now/);
    assert.match(d, /Data by CoinGecko API/);
  });
});
