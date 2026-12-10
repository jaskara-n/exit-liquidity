import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  findSale,
  priceAt,
  QUOTE_MINTS,
  summarizeSales,
  type ParsedTransaction,
  type PricedSale,
} from "./report.ts";

const W = "Wallet1111111111111111111111111111111111111";
const MEME = "Meme1111111111111111111111111111111111111111";

const bal = (accountIndex: number, mint: string, amount: string, decimals = 6, owner = W) => ({
  accountIndex,
  mint,
  owner,
  uiTokenAmount: { amount, decimals },
});

function tx(over: Partial<NonNullable<ParsedTransaction["meta"]>>): ParsedTransaction {
  return {
    blockTime: 1_765_000_000,
    transaction: {
      signatures: ["sig1"],
      message: { accountKeys: [{ pubkey: W }, { pubkey: "x" }] },
    },
    meta: {
      err: null,
      fee: 5_000,
      preBalances: [1_000_000_000, 0],
      postBalances: [1_000_000_000 - 5_000, 0],
      preTokenBalances: [],
      postTokenBalances: [],
      ...over,
    },
  };
}

describe("finding sales", () => {
  it("reads a token → USDC sale", () => {
    const sale = findSale(
      tx({
        preTokenBalances: [bal(2, MEME, "5000000"), bal(3, QUOTE_MINTS.USDC, "0")],
        postTokenBalances: [bal(2, MEME, "1000000"), bal(3, QUOTE_MINTS.USDC, "3800000")],
      }),
      W,
    );
    assert.deepEqual(sale?.received, { symbol: "USDC", amount: 3.8 });
    assert.equal(sale?.amount, 4);
    assert.equal(sale?.mint, MEME);
  });

  it("reads a token → SOL sale, adding back the fee and leaving out a closed account's rent", () => {
    const sale = findSale(
      tx({
        // The sold-out token account (index 2) holds its rent until it is closed.
        preBalances: [1_000_000_000, 0, 2_039_280],
        // +0.5 SOL from the swap, +rent from closing the sold-out account, −fee.
        postBalances: [1_000_000_000 + 500_000_000 + 2_039_280 - 5_000, 0, 0],
        preTokenBalances: [bal(2, MEME, "5000000")],
        postTokenBalances: [],
      }),
      W,
    );
    assert.deepEqual(sale?.received, { symbol: "SOL", amount: 0.5 });
    assert.equal(sale?.amount, 5);
  });

  it("doesn't read burning and closing a Token-2022 account (larger rent) as a sale", () => {
    const burn = tx({
      preBalances: [1_000_000_000, 0, 2_157_600],
      postBalances: [1_000_000_000 + 2_157_600 - 5_000, 0, 0],
      preTokenBalances: [bal(2, MEME, "5000000")],
      postTokenBalances: [],
    });
    assert.equal(findSale(burn, W), null);
  });

  it("ignores buys, plain transfers, failed transactions and other wallets' balances", () => {
    const buy = tx({
      preTokenBalances: [bal(2, MEME, "0"), bal(3, QUOTE_MINTS.USDC, "5000000")],
      postTokenBalances: [bal(2, MEME, "9000000"), bal(3, QUOTE_MINTS.USDC, "0")],
    });
    assert.equal(findSale(buy, W), null);
    const transfer = tx({
      preTokenBalances: [bal(2, MEME, "5000000")],
      postTokenBalances: [bal(2, MEME, "0")],
      preBalances: [1_000_000_000, 0],
      postBalances: [1_000_000_000 - 5_000 + 2_039_280 - 2_039_280, 0],
    });
    assert.equal(findSale(transfer, W), null);
    assert.equal(findSale({ ...buy, meta: { ...buy.meta!, err: { x: 1 } } }, W), null);
    const theirs = tx({
      preTokenBalances: [bal(2, MEME, "5000000", 6, "other")],
      postTokenBalances: [bal(2, MEME, "0", 6, "other"), bal(3, QUOTE_MINTS.USDC, "1", 6, "other")],
    });
    assert.equal(findSale(theirs, W), null);
  });
});

describe("pricing and habits", () => {
  it("prices a sale at the open of its candle, with the hour-before change", () => {
    const candles: [number, number, number, number, number, number][] = [
      [1000, 2.0, 0, 0, 0, 0],
      [1300, 1.9, 0, 0, 0, 0],
      [4600, 1.5, 0, 0, 0, 0],
    ];
    const p = priceAt(candles, 4700, 300);
    assert.equal(p?.price, 1.5);
    // The candle holding 4700 − 3600 = 1100 opened at 2.0.
    assert.equal(p?.priorHourChange, 1.5 / 2.0 - 1);
    assert.equal(priceAt(candles, 99_999, 300), null);
  });

  const sale = (at: string, mint: string, value: number, slip: number, change: number | null) =>
    ({
      signature: at,
      at,
      mint,
      symbol: mint,
      amount: 1,
      receivedUsd: value - slip,
      receivedSymbol: "USDC",
      marketValueUsd: value,
      slippageUsd: slip,
      slippagePct: slip / value,
      priceResolution: "5m",
      priorHourChange: change,
    }) satisfies PricedSale;

  it("sums slippage and finds selling habits", () => {
    const { totals, habits } = summarizeSales([
      sale("2026-12-01T10:00:00Z", "a", 1000, 100, -0.2),
      sale("2026-12-01T12:00:00Z", "a", 1000, 20, 0.01),
      sale("2026-12-05T03:00:00Z", "b", 400, 40, null),
    ]);
    assert.equal(totals.sales, 3);
    assert.equal(totals.slippageUsd, 160);
    assert.equal(totals.slippagePct, 160 / 2400);
    assert.equal(totals.worst?.signature, "2026-12-01T10:00:00Z");
    // Exits: "a" in two parts within a day, "b" in one go.
    assert.equal(habits.inOneGoPct, 0.5);
    assert.equal(habits.afterDropCount, 1);
    assert.equal(habits.afterDropPct, 0.5);
    assert.equal(habits.medianSaleUsd, 1000);
    assert.equal(habits.byHourUtc[10], 1);
    assert.equal(habits.byHourUtc[3], 1);
  });
});
