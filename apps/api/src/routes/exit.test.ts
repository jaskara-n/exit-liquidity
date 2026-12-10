import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type { CoinGeckoClient, Pool, TokenMarket } from "@exit-liquidity/coingecko";
import type { JupiterClient, Quote } from "@exit-liquidity/jupiter";

import { buildApp } from "../app.ts";
import { fakeRedis, fakeRpc, testEnv, tokenAccount } from "../test-helpers.ts";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const MEME = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const USDC = "EPjFWJ5vqoSJ8yWzF6mnaDcEdTMGTnPnPdgasnXWRxdt";
const SOL = "So11111111111111111111111111111111111111112";

// 1 signature (64 zero bytes) followed by a 3-byte "message".
const TX = Buffer.concat([Buffer.from([1]), Buffer.alloc(64), Buffer.from([7, 8, 9])]).toString(
  "base64",
);

const rpcCalls: { method: string; params: unknown[] }[] = [];
const rpc = await fakeRpc((method, params) => {
  rpcCalls.push({ method, params });
  switch (method) {
    case "getTokenAccountsByOwner": {
      const filter = params[1] as { programId?: string };
      if (filter.programId?.startsWith("Tokenz")) return { value: [] };
      return { value: [tokenAccount(MEME, "5000000000", 6)] }; // 5,000 MEME
    }
    case "getAccountInfo":
      return { value: null }; // no USDC associated account yet
    case "getBalance":
      return { value: 10_000_000 }; // 0.01 SOL
    case "getTokenSupply":
      return { value: { decimals: 6 } };
    case "getFeeForMessage":
      return { value: 105_000 };
    case "getMinimumBalanceForRentExemption":
      return 2_039_280;
    default:
      throw new Error(`unexpected ${method}`);
  }
});
after(() => rpc.close());

const pool = (address: string, reserveUsd: number, quote = SOL): Pool => ({
  address,
  name: "MEME / SOL",
  dex: "raydium",
  baseTokenAddress: MEME,
  quoteTokenAddress: quote,
  baseTokenPriceUsd: 1,
  quoteTokenPriceUsd: null,
  reserveUsd,
  feePct: null,
  volume24hUsd: 48_000,
  volume1hUsd: null,
  priceChange24hPct: null,
  priceChange1hPct: null,
  transactions24h: null,
  transactions1h: null,
  lockedLiquidityPct: null,
  createdAt: null,
});

const market = (address: string, symbol: string, priceUsd: number, pools: Pool[]): TokenMarket => ({
  address,
  name: symbol,
  symbol,
  decimals: address === SOL ? 9 : 6,
  imageUrl: null,
  coingeckoCoinId: null,
  priceUsd,
  fdvUsd: null,
  marketCapUsd: null,
  liquidityUsd: null,
  volume24hUsd: null,
  totalSupply: null,
  pools,
});

const coingecko = {
  async getTokenMarkets(addresses: readonly string[]) {
    const all: Record<string, TokenMarket> = {
      [MEME]: market(MEME, "MEME", 1, [pool("p1", 20_000)]),
      [USDC]: market(USDC, "USDC", 1, []),
      [SOL]: market(SOL, "SOL", 200, []),
    };
    return new Map(addresses.filter((a) => all[a]).map((a) => [a, all[a]!]));
  },
  async getTokenPools() {
    return [pool("p1", 20_000), pool("p2", 10_000)];
  },
} as unknown as CoinGeckoClient;

function jupiterReturning(outAmount: string) {
  const calls: string[] = [];
  const client: JupiterClient = {
    async quote(request) {
      calls.push("quote");
      return {
        inputMint: request.inputMint,
        inAmount: request.amount,
        outputMint: request.outputMint,
        outAmount,
        otherAmountThreshold: String(Math.floor(Number(outAmount) * 0.99)),
        swapMode: "ExactIn",
        slippageBps: request.slippageBps,
        priceImpactPct: "0.12",
        routePlan: [
          {
            swapInfo: {
              ammKey: "p1",
              label: "Raydium",
              inputMint: MEME,
              outputMint: USDC,
              inAmount: request.amount,
              outAmount,
              feeAmount: "2500000",
              feeMint: MEME,
            },
            percent: 100,
          },
        ],
      } satisfies Quote;
    },
    async swap() {
      calls.push("swap");
      return {
        swapTransaction: TX,
        lastValidBlockHeight: 123,
        prioritizationFeeLamports: 100_000,
        computeUnitLimit: 200_000,
      };
    },
    async swapInstructions() {
      throw new Error("not used");
    },
  };
  return { client, calls };
}

async function app(jupiter: JupiterClient) {
  return buildApp({
    env: testEnv({ SOLANA_RPC_URL: rpc.url }),
    db: {} as never,
    redis: fakeRedis() as never,
    pricesQueue: {} as never,
    coingecko,
    jupiter,
  });
}

describe("exit options and manual sell", () => {
  it("lists exit options with dollar amounts next to dumping now", async () => {
    const a = await app(jupiterReturning("1").client);
    const response = await a.inject({
      method: "GET",
      url: `/wallets/${WALLET}/tokens/${MEME}/exit-options`,
    });
    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.source, "CoinGecko API");
    assert.equal(body.balance.amount, 5_000);
    // $5,000 into the deepest pool ($10,000 of MEME on its side).
    assert.equal(body.analysis.dumpNow.receiveUsd, (10_000 * 5_000) / 15_000);
    const ids = body.analysis.options.map((o: { id: string }) => o.id);
    assert.ok(ids.includes("split-pools"));
    assert.ok(ids.includes("over-time-4"));
    assert.ok(
      body.analysis.options.every((o: Record<string, unknown>) => !("recommended" in o)),
      "no option is marked as what to do",
    );
    await a.close();
  });

  it("returns Jupiter's live quote, the costs and a warning when >5% off CoinGecko", async () => {
    // CoinGecko estimate for 1,000 MEME across both pools: 15,000 × 1,000 / 16,000 = $937.50.
    const jup = jupiterReturning("800000000"); // 800 USDC: 14.7% below
    const a = await app(jup.client);
    const response = await a.inject({
      method: "POST",
      url: "/sell/prepare",
      payload: { wallet: WALLET, mint: MEME, amountRaw: "1000000000", receive: "USDC" },
    });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();

    assert.deepEqual(jup.calls, ["quote", "swap"]);
    assert.equal(body.receive.amount, 800);
    assert.equal(body.jupiter.outUsd, 800);
    assert.equal(body.coingecko.estimateUsd, 937.5);
    assert.match(body.warning, /14\.7% below CoinGecko/);
    assert.equal(body.costs.networkFeeSol, 0.000105);
    assert.equal(body.costs.networkFeeUsd, 0.000105 * 200);
    assert.equal(body.costs.accountRentSol, 0.00203928);
    assert.equal(body.costs.swapFeesUsd, 2.5);
    assert.equal(body.transaction, TX);

    // The fee was asked for the transaction's message only (signatures stripped).
    const fee = rpcCalls.find((c) => c.method === "getFeeForMessage")!;
    assert.equal(fee.params[0], Buffer.from([7, 8, 9]).toString("base64"));
    await a.close();
  });

  it("does not warn when the quote is within 5%", async () => {
    const a = await app(jupiterReturning("920000000").client);
    const response = await a.inject({
      method: "POST",
      url: "/sell/prepare",
      payload: { wallet: WALLET, mint: MEME, amountRaw: "1000000000" },
    });
    assert.equal(response.json().warning, null);
    await a.close();
  });

  it("keeps enough SOL for fees and deposits when selling SOL", async () => {
    const a = await app(jupiterReturning("1").client);
    const response = await a.inject({
      method: "GET",
      url: `/wallets/${WALLET}/tokens/${SOL}/exit-options`,
    });
    const { balance } = response.json();
    // 0.01 SOL − (2 × 2,039,280 deposits + 5,000 fee + 1,000,000 priority cap).
    assert.equal(
      balance.sellableRawAmount,
      String(10_000_000 - (2 * 2_039_280 + 5_000 + 1_000_000)),
    );
    await a.close();
  });

  it("explains validation errors", async () => {
    const a = await app(jupiterReturning("1").client);
    const response = await a.inject({
      method: "POST",
      url: "/sell/prepare",
      payload: { wallet: WALLET, mint: MEME, amountRaw: "1.5" },
    });
    assert.equal(response.statusCode, 400);
    assert.match(response.json().message, /amountRaw: Amount must be a positive integer/);
    await a.close();
  });

  it("refuses to sell more than the wallet holds", async () => {
    const a = await app(jupiterReturning("1").client);
    const response = await a.inject({
      method: "POST",
      url: "/sell/prepare",
      payload: { wallet: WALLET, mint: MEME, amountRaw: "5000000001" },
    });
    assert.equal(response.statusCode, 400);
    await a.close();
  });
});
