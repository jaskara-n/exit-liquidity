import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { TokenInfo, WalletPnl } from "@exit-liquidity/coingecko";

import { exitLine, realPnl, tokenRisk, walletRisk } from "./insights.ts";
import { pool } from "./test-fixtures.ts";
import type { ValuedHolding, WalletValuation } from "./valuation.ts";

const SOL = "So11111111111111111111111111111111111111112";

const holding = (mint: string, shown: number, real: number, amount = 1000): ValuedHolding => ({
  mint,
  name: mint,
  symbol: mint.toUpperCase(),
  imageUrl: null,
  amount,
  priceUsd: shown / amount,
  shownValueUsd: shown,
  ifSoldNowUsd: real,
  gapUsd: shown - real,
  gapPct: 1 - real / shown,
  liquidityUsd: 10_000,
  poolCount: 1,
  noLiquidity: false,
  frozenAmount: 0,
});

const valuation = (holdings: ValuedHolding[]): WalletValuation => {
  const shown = holdings.reduce((s, h) => s + h.shownValueUsd, 0);
  const real = holdings.reduce((s, h) => s + h.ifSoldNowUsd, 0);
  return {
    holdings,
    untracked: [],
    totals: {
      shownValueUsd: shown,
      ifSoldNowUsd: real,
      gapUsd: shown - real,
      gapPct: 1 - real / shown,
    },
  };
};

const info = (over: Partial<TokenInfo>): TokenInfo => ({
  address: "x",
  name: "x",
  symbol: "x",
  imageUrl: null,
  coingeckoCoinId: null,
  websites: [],
  description: null,
  gtScore: null,
  gtVerified: null,
  mintable: false,
  freezable: false,
  holdersCount: null,
  holdersDistribution: [{ key: "top_10", label: "Top 10", pct: 80 }],
  isHoneypot: false,
  categories: [],
  ...over,
});

describe("risk score", () => {
  it("scores a token from exit loss, holder concentration and contract checks", () => {
    const risk = tokenRisk(holding("meme", 1000, 600), info({ mintable: true }));
    // exit 80 (40% loss ×2) ×35 + top10 80 ×20 + contract 50 ×25 = 5650 / 80
    assert.equal(risk.score, Math.round(5650 / 80));
    assert.ok(risk.reasons.some((r) => r.includes("40%")));
    assert.ok(risk.reasons.some((r) => r.includes("minted")));
  });

  it("weights the wallet score by shown value and explains each factor", () => {
    const v = valuation([holding("meme", 900, 450), holding("safe", 100, 100)]);
    const infos = new Map([
      ["meme", info({ isHoneypot: true })],
      ["safe", info({ holdersDistribution: [{ key: "top_10", label: "Top 10", pct: 10 }] })],
    ]);
    const risk = walletRisk(v, infos);
    const byKey = Object.fromEntries(risk.factors.map((f) => [f.key, f.value]));
    assert.equal(byKey.exit_loss, 90); // (100×900 + 0×100) / 1000
    assert.equal(byKey.holder_concentration, 73); // (80×900 + 10×100) / 1000
    assert.equal(byKey.contract, 90);
    assert.equal(byKey.portfolio_concentration, 90);
    assert.equal(risk.score, Math.round(90 * 0.35 + 73 * 0.2 + 90 * 0.25 + 90 * 0.2));
    assert.equal(risk.level, "high");
    assert.equal(risk.tokens[0]!.mint, "meme");
  });
});

describe("real profit/loss", () => {
  it("compares the cost of what is held with the shown and the real value", () => {
    const pnl: WalletPnl = {
      realizedPnlUsd: 120,
      unrealizedPnlUsd: null,
      tokens: [
        {
          address: "meme",
          symbol: "MEME",
          realizedPnlUsd: 120,
          unrealizedPnlUsd: 500,
          averageBuyPriceUsd: 0.5,
          averageSellPriceUsd: null,
          totalBuyCount: 2,
          totalSellCount: 1,
          totalBuyAmount: null,
          totalSellAmount: null,
          totalBuyUsd: null,
          totalSellUsd: null,
        },
      ],
    };
    const result = realPnl(valuation([holding("meme", 1000, 400)]), pnl);
    assert.equal(result.available, true);
    const t = result.tokens[0]!;
    assert.equal(t.costBasisUsd, 500);
    assert.equal(t.shownPnlUsd, 500);
    assert.equal(t.realPnlUsd, -100);
    assert.equal(result.realizedUsd, 120);
    assert.equal(result.realUnrealizedUsd, -100);
  });

  it("says so when CoinGecko has no wallet profit/loss", () => {
    const result = realPnl(valuation([holding("meme", 1000, 400)]), null);
    assert.equal(result.available, false);
    assert.ok(result.reason);
  });
});

describe("exit line", () => {
  const pools = [pool("p", 20_000, { baseTokenAddress: "meme", quoteTokenAddress: SOL })];
  const holders = [
    { rank: 1, address: "whale", amount: 5000, percentage: 5, valueUsd: 5000 },
    { rank: 2, address: "me", amount: 1000, percentage: 1, valueUsd: 1000 },
    { rank: 3, address: "small", amount: 10, percentage: 0.01, valueUsd: 10 },
  ];

  it("counts the holders ahead and what is left for you after they sell", () => {
    const line = exitLine({
      wallet: "me",
      mint: "meme",
      yourAmount: 1000,
      priceUsd: 1,
      holders,
      pools,
    });
    assert.equal(line.rank, 2);
    assert.equal(line.aheadCount, 1);
    assert.equal(line.aheadValueUsd, 5000);
    // Depth $10,000 per side = 10,000 tokens. After 5,000 sold: 15,000 tokens, $6,666.67.
    const q = (10_000 * 10_000) / 15_000;
    assert.ok(Math.abs(line.ifAheadSellFirst!.poolLeftUsd - q) < 1e-6);
    assert.ok(Math.abs(line.ifAheadSellFirst!.yourReceiveUsd - (q * 1000) / 16_000) < 1e-6);
  });

  it("has no rank when the wallet is beyond the holders checked", () => {
    const line = exitLine({
      wallet: "tiny",
      mint: "meme",
      yourAmount: 1,
      priceUsd: 1,
      holders: holders.slice(0, 2),
      pools,
    });
    assert.equal(line.rank, null);
    assert.equal(line.aheadCount, 2);
  });

  it("is unavailable without top holders", () => {
    const line = exitLine({
      wallet: "me",
      mint: "meme",
      yourAmount: 1,
      priceUsd: 1,
      holders: null,
      pools,
    });
    assert.equal(line.available, false);
  });
});
