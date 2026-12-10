import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CoinGeckoClient, Pool, TokenMarket } from "@exit-liquidity/coingecko";

import { buildApp } from "../app.ts";
import { fakeRedis, testEnv } from "../test-helpers.ts";

const REAL = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const COPY = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const SOL = "So11111111111111111111111111111111111111112";

const pool = (base: string, reserveUsd: number): Pool => ({
  address: `pool-${base.slice(0, 4)}`,
  name: "BONK / SOL",
  dex: "raydium",
  baseTokenAddress: base,
  quoteTokenAddress: SOL,
  baseTokenPriceUsd: 1,
  quoteTokenPriceUsd: 150,
  reserveUsd,
  feePct: null,
  volume24hUsd: 1_000,
  volume1hUsd: null,
  priceChange24hPct: -3,
  priceChange1hPct: null,
  transactions24h: { buys: 10, sells: 5, buyers: 8, sellers: 4 },
  transactions1h: null,
  lockedLiquidityPct: 100,
  createdAt: "2024-01-01T00:00:00Z",
});

const market = (address: string, coinId: string | null, reserve: number): TokenMarket => ({
  address,
  name: "Bonk",
  symbol: "BONK",
  decimals: 5,
  imageUrl: null,
  coingeckoCoinId: coinId,
  priceUsd: 1,
  fdvUsd: null,
  marketCapUsd: null,
  liquidityUsd: reserve,
  volume24hUsd: 1_000,
  totalSupply: null,
  pools: [pool(address, reserve)],
});

const markets: Record<string, TokenMarket> = {
  [REAL]: market(REAL, "bonk", 8_000),
  [COPY]: market(COPY, null, 50_000),
};

const coingecko = {
  async searchPools() {
    return {
      pools: [],
      tokens: new Map([
        [COPY, markets[COPY]!],
        [REAL, markets[REAL]!],
      ]),
    };
  },
  async searchCoins() {
    return [{ id: "bonk", name: "Bonk", symbol: "BONK", marketCapRank: 60, thumb: null }];
  },
  async getCoin(id: string) {
    return id === "bonk"
      ? {
          id,
          name: "Bonk",
          symbol: "bonk",
          imageUrl: null,
          solanaAddress: REAL,
          marketCapRank: 60,
          priceUsd: 1,
          marketCapUsd: null,
          volume24hUsd: null,
          priceChange24hPct: null,
          athUsd: null,
          athChangePct: null,
          categories: ["Meme"],
          homepage: null,
        }
      : null;
  },
  async getTokenMarkets(addresses: readonly string[]) {
    return new Map(addresses.filter((a) => markets[a]).map((a) => [a, markets[a]!]));
  },
  async getTokenPools(mint: string) {
    return markets[mint]?.pools ?? [];
  },
  async getTokenInfo() {
    return {
      address: REAL,
      name: "Bonk",
      symbol: "BONK",
      imageUrl: null,
      coingeckoCoinId: "bonk",
      websites: [],
      description: null,
      gtScore: 80,
      gtVerified: true,
      mintable: false,
      freezable: false,
      holdersCount: 900_000,
      holdersDistribution: [{ key: "top_10", label: "Top 10", pct: 30 }],
      isHoneypot: false,
      categories: [],
    };
  },
} as unknown as CoinGeckoClient;

const build = () =>
  buildApp({
    env: testEnv(),
    db: {} as never,
    redis: fakeRedis() as never,
    pricesQueue: {} as never,
    coingecko,
  });

describe("before buying", () => {
  it("search marks the mint CoinGecko lists, even when a copy has more liquidity", async () => {
    const app = await build();
    const response = await app.inject({ method: "GET", url: "/search?q=bonk" });
    const body = response.json();
    assert.equal(body.source, "CoinGecko API");
    assert.deepEqual(
      body.results.map((r: { mint: string; listed: boolean }) => [r.mint, r.listed]),
      [
        [REAL, true],
        [COPY, false],
      ],
    );
    await app.close();
  });

  it("shows the round trip, safe sizes and the health card", async () => {
    const app = await build();
    const response = await app.inject({ method: "GET", url: `/tokens/${REAL}/check?amount=1000` });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    // Depth 4,000: 1,000 × 4,000 / 6,000.
    assert.ok(Math.abs(body.roundTrip.returnUsd - 666.6666666) < 1e-3);
    assert.equal(body.realToken.listed, true);
    assert.equal(body.safeSizes.length, 3);
    assert.ok(body.safeSizes[0].amountUsd > 0);
    assert.equal(body.health.holdersCount, 900_000);
    assert.equal(body.health.mintable, false);
    assert.deepEqual(body.health.transactions24h, { buys: 10, sells: 5, buyers: 8, sellers: 4 });
    await app.close();
  });
});
