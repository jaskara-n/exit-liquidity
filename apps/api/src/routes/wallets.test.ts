import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type { CoinGeckoClient } from "@exit-liquidity/coingecko";

import { buildApp } from "../app.ts";
import { fakeRedis, fakeRpc, testEnv, tokenAccount } from "../test-helpers.ts";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const SOL = "So11111111111111111111111111111111111111112";
const UNKNOWN_A = "UnknownA11111111111111111111111111111111111";
const UNKNOWN_B = "UnknownB11111111111111111111111111111111111";

const rpc = await fakeRpc((method, params) => {
  if (method === "getBalance") return { value: 2_000_000_000 };
  if (method === "getTokenAccountsByOwner") {
    const { programId } = params[1] as { programId: string };
    if (programId.startsWith("Tokenz")) return { value: [tokenAccount(UNKNOWN_B, "5", 0 + 2)] };
    return {
      value: [
        tokenAccount(BONK, "100000000000", 5), // 1,000,000 BONK
        tokenAccount(UNKNOWN_A, "123", 0 + 1),
        tokenAccount("NftMint1111111111111111111111111111111111111", "1", 0),
        tokenAccount("EmptyMint111111111111111111111111111111111111", "0", 6),
      ],
    };
  }
  throw new Error(`unexpected ${method}`);
});
after(() => rpc.close());

const pool = (address: string, reserveUsd: number) => ({
  address,
  name: "X / SOL",
  dex: "raydium",
  baseTokenAddress: null,
  quoteTokenAddress: null,
  baseTokenPriceUsd: null,
  quoteTokenPriceUsd: null,
  reserveUsd,
  feePct: null,
  volume24hUsd: null,
  volume1hUsd: null,
  priceChange24hPct: null,
  priceChange1hPct: null,
  transactions24h: null,
  transactions1h: null,
  lockedLiquidityPct: null,
  createdAt: null,
});

const coingeckoCalls: string[][] = [];
const coingecko = {
  async getTokenMarkets(addresses: readonly string[]) {
    coingeckoCalls.push([...addresses]);
    const m = new Map();
    for (const a of addresses) {
      if (a === BONK) m.set(a, market(a, "BONK", 0.00002, [pool("bonkpool", 40)]));
      if (a === SOL) m.set(a, market(a, "SOL", 150, [pool("solpool", 50_000_000)]));
    }
    return m;
  },
} as unknown as CoinGeckoClient;

function market(
  address: string,
  symbol: string,
  priceUsd: number,
  pools: ReturnType<typeof pool>[],
) {
  return {
    address,
    name: symbol,
    symbol,
    decimals: null,
    imageUrl: null,
    coingeckoCoinId: null,
    priceUsd,
    fdvUsd: null,
    marketCapUsd: null,
    liquidityUsd: null,
    volume24hUsd: null,
    totalSupply: null,
    pools,
  };
}

describe("GET /wallets/:address/real-value", () => {
  it("values tracked tokens from CoinGecko pools and counts untracked ones without values", async () => {
    const app = await buildApp({
      env: testEnv({ SOLANA_RPC_URL: rpc.url }),
      db: {} as never,
      redis: fakeRedis() as never,
      pricesQueue: {} as never,
      coingecko,
    });
    const response = await app.inject({ method: "GET", url: `/wallets/${WALLET}/real-value` });
    assert.equal(response.statusCode, 200);
    const body = response.json();

    assert.equal(body.source, "CoinGecko API");
    assert.equal(body.untrackedCount, 2);
    assert.deepEqual(body.untracked.sort(), [UNKNOWN_A, UNKNOWN_B]);
    assert.deepEqual(
      body.holdings.map((h: { symbol: string }) => h.symbol),
      ["SOL", "BONK"],
    );

    const bonk = body.holdings.find((h: { symbol: string }) => h.symbol === "BONK");
    assert.equal(bonk.shownValueUsd, 20);
    // $20 into a pool with $20 of BONK on its side returns $10.
    assert.equal(bonk.ifSoldNowUsd, 10);

    // Totals only include tracked tokens.
    assert.equal(body.totals.shownValueUsd, 300 + 20);

    // NFTs and empty accounts are not sent to CoinGecko.
    assert.equal(coingeckoCalls.length, 1);
    assert.equal(coingeckoCalls[0]!.length, 4);
    await app.close();
  });

  it("rejects a malformed address", async () => {
    const app = await buildApp({
      env: testEnv(),
      db: {} as never,
      redis: fakeRedis() as never,
      pricesQueue: {} as never,
      coingecko,
    });
    const response = await app.inject({ method: "GET", url: "/wallets/not-an-address/real-value" });
    assert.equal(response.statusCode, 400);
    await app.close();
  });
});
