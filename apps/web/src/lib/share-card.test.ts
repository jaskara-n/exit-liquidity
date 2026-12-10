import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { BacktestDump, RealValue } from "./api.ts";
import {
  CARD_HEIGHT,
  cardFileName,
  dumpCard,
  exitSummary,
  formatChangePct,
  formatLoss,
  isBase58Address,
  layoutCard,
  walletCard,
  wrapText,
} from "./share-card.ts";

describe("isBase58Address", () => {
  it("accepts a real-looking address and rejects bad ones", () => {
    assert.ok(isBase58Address("So11111111111111111111111111111111111111112"));
    assert.ok(isBase58Address("  So11111111111111111111111111111111111111112 "));
    assert.equal(isBase58Address("short"), false);
    assert.equal(isBase58Address("0".repeat(40)), false); // 0 is not base58
    assert.equal(isBase58Address("A".repeat(45)), false);
  });
});

describe("formatting", () => {
  it("formats exits as loss", () => {
    assert.equal(
      exitSummary({ sizeUsd: 1000, returnsUsd: 612, lossPct: 0.388 }),
      "Sell $1,000.00 → get $612.00 (−38.8%)",
    );
  });
  it("formats loss and gain", () => {
    assert.equal(formatLoss(0.1), "−10.0%");
    assert.equal(formatLoss(-0.05), "+5.0%");
    assert.equal(formatLoss(0), "0.0%");
  });
  it("formats CoinGecko percent", () => {
    assert.equal(formatChangePct(-12.34), "−12.3%");
    assert.equal(formatChangePct(5), "+5.0%");
    assert.equal(formatChangePct(null), "—");
  });
});

describe("wrapText", () => {
  it("wraps on word boundaries", () => {
    assert.deepEqual(wrapText("aa bb cc dd", 5), ["aa bb", "cc dd"]);
    assert.deepEqual(wrapText("", 5), []);
    assert.deepEqual(wrapText("longerword x", 4), ["longerword", "x"]);
  });
});

describe("layoutCard", () => {
  it("keeps the minimum height and grows with rows", () => {
    assert.equal(layoutCard(2).height, CARD_HEIGHT);
    const big = layoutCard(10);
    assert.ok(big.height > CARD_HEIGHT);
    assert.equal(big.rowY.length, 10);
    assert.ok(big.footerY > big.rowY[9]!);
  });
});

describe("cards", () => {
  const value = {
    totals: { shownValueUsd: 1000, ifSoldNowUsd: 800, gapUsd: 200, gapPct: 0.2 },
  } as RealValue;
  it("wallet card carries real numbers and attribution", () => {
    const c = walletCard("So11111111111111111111111111111111111111112", value, null, "https://x/y");
    assert.equal(c.headline.value, "$800.00");
    assert.equal(c.rows[0]!.value, "$1,000.00");
    assert.equal(c.rows[1]!.tone, "bad");
    assert.equal(c.attribution, "Data by CoinGecko API");
    assert.equal(c.footer, "https://x/y");
  });
  it("dump card lists every strategy", () => {
    const dump: BacktestDump = {
      start: "",
      peakAt: "",
      troughAt: "",
      peakPrice: 2,
      troughPrice: 1,
      dropPct: 0.5,
      strategies: [
        { key: "a", label: "Sell all", returnsUsd: 500, lossPct: 0.5, soldAt: [] },
        { key: "b", label: "Early", returnsUsd: 1100, lossPct: -0.1, soldAt: [] },
      ],
    };
    const c = dumpCard("ABC", "m", dump, 1000, "u");
    assert.equal(c.headline.value, "−50.0%");
    assert.equal(c.rows.length, 2);
    assert.equal(c.rows[1]!.tone, "good");
    assert.equal(cardFileName(c), "exit-liquidity-abc-dump.png");
  });
});
