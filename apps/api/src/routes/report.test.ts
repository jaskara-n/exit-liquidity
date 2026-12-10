import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { CoinGeckoClient, Pool, TokenMarket } from "@exit-liquidity/coingecko";
import { QUOTE_MINTS } from "@exit-liquidity/market";

import { buildApp } from "../app.ts";
import { fakeRedis, fakeRpc, testEnv } from "../test-helpers.ts";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const MEME = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ODD = "Odd1111111111111111111111111111111111111111";
const T0 = 1_765_000_000; // a candle boundary is not needed: candles are 300 s from here

const bal = (accountIndex: number, mint: string, amount: string) => ({
  accountIndex,
  mint,
  owner: WALLET,
  uiTokenAmount: { amount, decimals: 6 },
});
const sale = (signature: string, at: number, mint: string, sold: string, usdc: string) => ({
  blockTime: at,
  transaction: { signatures: [signature], message: { accountKeys: [{ pubkey: WALLET }] } },
  meta: {
    err: null,
    fee: 5_000,
    preBalances: [1e9],
    postBalances: [1e9 - 5_000],
    preTokenBalances: [bal(1, mint, sold), bal(2, QUOTE_MINTS.USDC, "0")],
    postTokenBalances: [bal(1, mint, "0"), bal(2, QUOTE_MINTS.USDC, usdc)],
  },
});
const txs: Record<string, unknown> = {
  // 100 MEME at $1 → 90 USDC: $10 slippage.
  s1: sale("s1", T0 + 60, MEME, "100000000", "90000000"),
  // 50 MEME two days later at $1 → 49 USDC.
  s2: sale("s2", T0 + 2 * 86_400 + 60, MEME, "50000000", "49000000"),
  // A token CoinGecko doesn't list: found, but left unpriced.
  s3: sale("s3", T0 + 120, ODD, "1000000", "1000000"),
  // Not a sale: a plain SOL transfer.
  s4: {
    blockTime: T0,
    transaction: { signatures: ["s4"], message: { accountKeys: [{ pubkey: WALLET }] } },
    meta: {
      err: null,
      fee: 5_000,
      preBalances: [2e9],
      postBalances: [1e9],
      preTokenBalances: [],
      postTokenBalances: [],
    },
  },
};

const rpc = await fakeRpc((method, params) => {
  switch (method) {
    case "getSignaturesForAddress":
      return [...Object.keys(txs), "failed"].map((signature) => ({
        signature,
        err: signature === "failed" ? { InstructionError: [0, "x"] } : null,
      }));
    case "getTransaction":
      return txs[params[0] as string] ?? null;
    default:
      throw new Error(`unexpected ${method}`);
  }
});

const pool = (mint: string): Pool =>
  ({
    address: `pool-${mint}`,
    baseTokenAddress: mint,
    quoteTokenAddress: QUOTE_MINTS.USDC,
    reserveUsd: 100_000,
  }) as Pool;
const markets = new Map<string, TokenMarket>([
  [MEME, { address: MEME, symbol: "MEME", priceUsd: 0.5, pools: [pool(MEME)] } as TokenMarket],
  [
    QUOTE_MINTS.USDC,
    { address: QUOTE_MINTS.USDC, symbol: "USDC", priceUsd: 1, pools: [] } as never,
  ],
]);
const ohlcvCalls: string[] = [];
const coingecko = {
  async getTokenMarkets(addresses: readonly string[]) {
    return new Map(addresses.flatMap((a) => (markets.has(a) ? [[a, markets.get(a)!]] : [])));
  },
  async getPoolOhlcv(
    pool: string,
    timeframe: string,
    opts: { beforeTimestamp: number; token: string },
  ) {
    ohlcvCalls.push(`${pool}:${timeframe}`);
    // Only hourly candles exist for the later sale, to exercise the fallback.
    if (timeframe === "minute" && opts.beforeTimestamp > T0 + 86_400) return [];
    const step = timeframe === "minute" ? 300 : 3_600;
    const start = opts.beforeTimestamp - 13 * step;
    return Array.from({ length: 13 }, (_, i) => {
      const t = Math.floor((start + i * step) / step) * step;
      return [t, 1, 1, 1, 1, 0];
    });
  },
} as unknown as CoinGeckoClient;

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => {
  app = await buildApp({
    env: testEnv({ SOLANA_RPC_URL: rpc.url }),
    db: {} as never,
    redis: fakeRedis() as never,
    pricesQueue: {} as never,
    coingecko,
  });
});
after(async () => {
  await app.close();
  await rpc.close();
});

describe("report card", () => {
  it("measures each sale against CoinGecko's price at that moment", async () => {
    const response = await app.inject({ method: "GET", url: `/wallets/${WALLET}/report-card` });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.equal(body.source, "CoinGecko API");
    assert.equal(body.transactionsChecked, 4, "the failed transaction is left out");
    assert.equal(body.unpriced, 1);
    assert.deepEqual(
      body.sales.map((s: { signature: string }) => s.signature),
      ["s2", "s1"],
    );
    const [s2, s1] = body.sales;
    assert.equal(s1.marketValueUsd, 100);
    assert.equal(s1.receivedUsd, 90);
    assert.equal(s1.slippageUsd, 10);
    assert.equal(s1.priceResolution, "5m");
    assert.equal(s2.priceResolution, "1h");
    assert.equal(s2.slippageUsd, 1);
    assert.equal(body.totals.slippageUsd, 11);
    assert.equal(body.period.from, new Date((T0 + 60) * 1000).toISOString());
    assert.equal(body.habits.inOneGoPct, 1);
  });

  it("caches the report", async () => {
    const before = ohlcvCalls.length;
    const response = await app.inject({ method: "GET", url: `/wallets/${WALLET}/report-card` });
    assert.equal(response.statusCode, 200);
    assert.equal(ohlcvCalls.length, before);
  });

  it("rejects an address that isn't Solana", async () => {
    const response = await app.inject({ method: "GET", url: "/wallets/nope/report-card" });
    assert.equal(response.statusCode, 400);
  });
});
