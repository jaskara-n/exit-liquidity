import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { CoinGeckoClient, Pool, TokenMarket } from "@exit-liquidity/coingecko";
import { QUOTE_MINTS } from "@exit-liquidity/market";

import { buildApp } from "../app.ts";
import { fakeRedis, testEnv } from "../test-helpers.ts";

const THIN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const DEEP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

const pool = (mint: string, reserveUsd: number): Pool =>
  ({
    address: `pool-${mint.slice(0, 4)}`,
    name: `${mint.slice(0, 4)} / SOL`,
    dex: "raydium",
    baseTokenAddress: mint,
    quoteTokenAddress: QUOTE_MINTS.SOL,
    reserveUsd,
    feePct: null,
    priceChange24hPct: -12.5,
  }) as Pool;
const market = (mint: string, reserveUsd: number): TokenMarket =>
  ({
    address: mint,
    name: mint.slice(0, 4),
    symbol: mint.slice(0, 4),
    imageUrl: null,
    priceUsd: 1,
    volume24hUsd: 5_000,
    pools: [pool(mint, reserveUsd)],
  }) as TokenMarket;
const markets = new Map([
  [THIN, market(THIN, 2_000)],
  [DEEP, market(DEEP, 2_000_000)],
]);

let candles: number[][] = [];
const coingecko = {
  async getTrendingPools() {
    return [pool(DEEP, 2_000_000), pool(THIN, 2_000)];
  },
  async getTokenMarkets(addresses: readonly string[]) {
    return new Map(addresses.flatMap((a) => (markets.has(a) ? [[a, markets.get(a)!]] : [])));
  },
  async getPoolOhlcv() {
    return candles;
  },
} as unknown as CoinGeckoClient;

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => {
  app = await buildApp({
    env: testEnv(),
    db: {} as never,
    redis: fakeRedis() as never,
    pricesQueue: {} as never,
    coingecko,
  });
});
after(() => app.close());

describe("explore", () => {
  it("lists the costliest exits first, from trending pools", async () => {
    const response = await app.inject({ method: "GET", url: "/explore/worst-exits" });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.deepEqual(body.sizesUsd, [1_000, 10_000]);
    assert.deepEqual(
      body.tokens.map((t: { mint: string }) => t.mint),
      [THIN, DEEP],
      "SOL itself is left out",
    );
    // $1,000 into $1,000 of token-side depth returns $500.
    assert.equal(body.tokens[0].exits[0].returnsUsd, 500);
    assert.equal(body.tokens[0].exits[0].lossPct, 0.5);
    assert.equal(body.tokens[0].priceChange24hPct, -12.5);
    assert.equal(body.source, "CoinGecko API");
  });

  it("backtests exits during a past dump", async () => {
    const t0 = 1_765_000_000;
    const closes = [10, 10, 9.5, 8.9, 7, 5, 6, 6, 6, 6];
    candles = closes.map((c, i) => [t0 + i * 3_600, c, c, c, c, 1]);
    const response = await app.inject({ method: "GET", url: `/explore/backtests/${THIN}?days=5` });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.equal(body.available, true);
    assert.equal(body.pool.address, "pool-DezX");
    assert.equal(body.dumps.length, 1);
    const [dump] = body.dumps;
    assert.equal(dump.dropPct, 0.5);
    assert.equal(dump.peakAt, new Date(t0 * 1000).toISOString());
    const held = dump.strategies.find((s: { key: string }) => s.key === "held");
    assert.equal(held.returnsUsd, 600);
    assert.match(body.note, /no history of pool liquidity/);
  });

  it("says when CoinGecko doesn't track the token", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/explore/backtests/So11111111111111111111111111111111111111112",
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().available, false);
  });

  it("rejects a bad mint or range", async () => {
    assert.equal(
      (await app.inject({ method: "GET", url: "/explore/backtests/nope" })).statusCode,
      400,
    );
    assert.equal(
      (await app.inject({ method: "GET", url: `/explore/backtests/${THIN}?days=500` })).statusCode,
      400,
    );
  });
});
