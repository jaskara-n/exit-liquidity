import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import type { CoinGeckoClient, Pool, TokenMarket, WalletPnl } from "@exit-liquidity/coingecko";
import * as schema from "@exit-liquidity/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { SignJWT } from "jose";

import { buildApp } from "../app.ts";
import { SESSION_COOKIE } from "../auth/session.ts";
import { fakeRedis, fakeRpc, testEnv, tokenAccount } from "../test-helpers.ts";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const MEME = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const SOL = "So11111111111111111111111111111111111111112";
const SECRET = "h".repeat(32);

const rpc = await fakeRpc((method, params) => {
  switch (method) {
    case "getBalance":
      return { value: 0 };
    case "getTokenAccountsByOwner": {
      const filter = params[1] as { programId?: string };
      if (filter.programId?.startsWith("Tokenz")) return { value: [] };
      return { value: [tokenAccount(MEME, "1000000000", 6)] }; // 1,000 MEME
    }
    default:
      throw new Error(`unexpected ${method}`);
  }
});

const pool: Pool = {
  address: "p1",
  name: "MEME / SOL",
  dex: "raydium",
  baseTokenAddress: MEME,
  quoteTokenAddress: SOL,
  baseTokenPriceUsd: 1,
  quoteTokenPriceUsd: null,
  reserveUsd: 20_000,
  feePct: null,
  volume24hUsd: null,
  volume1hUsd: null,
  priceChange24hPct: null,
  priceChange1hPct: null,
  transactions24h: null,
  transactions1h: null,
  lockedLiquidityPct: null,
  createdAt: null,
};
const market: TokenMarket = {
  address: MEME,
  name: "Meme",
  symbol: "MEME",
  decimals: 6,
  imageUrl: null,
  coingeckoCoinId: null,
  priceUsd: 1,
  fdvUsd: null,
  marketCapUsd: null,
  liquidityUsd: null,
  volume24hUsd: null,
  totalSupply: null,
  pools: [pool],
};
let walletPnl: WalletPnl | null = null;
const coingecko = {
  async getTokenMarkets(addresses: readonly string[]) {
    return new Map(addresses.includes(MEME) ? [[MEME, market]] : []);
  },
  async getTokenPools() {
    return [pool];
  },
  async getTokenInfo() {
    return {
      address: MEME,
      name: "Meme",
      symbol: "MEME",
      imageUrl: null,
      coingeckoCoinId: null,
      websites: [],
      description: null,
      gtScore: null,
      gtVerified: null,
      mintable: true,
      freezable: false,
      holdersCount: 900,
      holdersDistribution: [{ key: "top_10", label: "Top 10", pct: 60 }],
      isHoneypot: false,
      categories: [],
    };
  },
  async getWalletPnl() {
    return walletPnl;
  },
  async getTopHolders() {
    return [
      { rank: 1, address: "whale1", amount: 50_000, percentage: 5, valueUsd: 50_000 },
      { rank: 2, address: "whale2", amount: 4_000, percentage: 0.4, valueUsd: 4_000 },
      { rank: 3, address: WALLET, amount: 1_000, percentage: 0.1, valueUsd: 1_000 },
    ];
  },
} as unknown as CoinGeckoClient;

const client = new PGlite();
const db = drizzle(client, { schema });
let app: Awaited<ReturnType<typeof buildApp>>;
let cookie = "";

before(async () => {
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../../../packages/db/migrations", import.meta.url)),
  });
  await db.insert(schema.wallets).values({ address: WALLET });
  app = await buildApp({
    env: testEnv({ SOLANA_RPC_URL: rpc.url, SESSION_SECRET: SECRET, VAPID_PUBLIC_KEY: "BPub" }),
    db: db as never,
    redis: fakeRedis() as never,
    pricesQueue: {} as never,
    coingecko,
  });
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(WALLET)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(SECRET));
  cookie = `${SESSION_COOKIE}=${token}`;
});
after(async () => {
  await app.close();
  await rpc.close();
  await client.close();
});

const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as never, headers: { cookie } });

describe("while holding", () => {
  it("scores the wallet's risk and says when CoinGecko has no profit/loss", async () => {
    const response = await call("GET", `/wallets/${WALLET}/insights`);
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json();
    assert.equal(body.source, "CoinGecko API");
    // $1,000 into $10,000 of depth returns $909.09: a 9.1% loss scores 18.
    const exit = body.risk.factors.find((f: { key: string }) => f.key === "exit_loss");
    assert.equal(exit.value, 18);
    assert.ok(body.risk.tokens[0].reasons.some((r: string) => r.includes("minted")));
    assert.equal(body.pnl.available, false);
    assert.ok(body.pnl.reason);
  });

  it("shows real profit/loss from CoinGecko's average buy price", async () => {
    walletPnl = {
      realizedPnlUsd: 50,
      unrealizedPnlUsd: null,
      tokens: [
        {
          address: MEME,
          symbol: "MEME",
          realizedPnlUsd: 50,
          unrealizedPnlUsd: null,
          averageBuyPriceUsd: 0.95,
          averageSellPriceUsd: null,
          totalBuyCount: 1,
          totalSellCount: 0,
          totalBuyAmount: null,
          totalSellAmount: null,
          totalBuyUsd: null,
          totalSellUsd: null,
        },
      ],
    };
    // A different address, so the cached "no PnL" answer for WALLET is not reused.
    const other = "8WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
    const body = (await call("GET", `/wallets/${other}/insights`)).json();
    const t = body.pnl.tokens[0];
    assert.equal(t.costBasisUsd, 950);
    assert.ok(Math.abs(t.shownPnlUsd - 50) < 1e-9);
    assert.ok(t.realPnlUsd < 0, "the real value is below what was paid");
  });

  it("puts the wallet in the exit line", async () => {
    const body = (await call("GET", `/wallets/${WALLET}/tokens/${MEME}/exit-line`)).json();
    assert.equal(body.rank, 3);
    assert.equal(body.aheadCount, 2);
    assert.equal(body.aheadValueUsd, 54_000);
    assert.equal(body.poolLiquidityUsd, 20_000);
    assert.deepEqual(body.distribution, [{ label: "Top 10", percent: 60 }]);
  });

  it("records value over time for the signed-in wallet", async () => {
    const response = await call("GET", "/me/value-history?days=7");
    assert.equal(response.statusCode, 200);
    const { points } = response.json();
    assert.equal(points.length, 1);
    assert.equal(points[0].shownUsd, 1000);
    // A second call within half an hour does not add a point.
    assert.equal((await call("GET", "/me/value-history")).json().points.length, 1);
  });
});

describe("alerts", () => {
  it("serves the push key and stores this device's subscription", async () => {
    assert.deepEqual((await app.inject({ url: "/push/public-key" })).json(), { publicKey: "BPub" });
    const sub = { endpoint: "https://push.example/abc", keys: { p256dh: "p", auth: "a" } };
    assert.equal((await call("POST", "/me/push/subscriptions", sub)).statusCode, 201);
    const rows = await db.select().from(schema.pushSubscriptions);
    assert.equal(rows[0]!.walletAddress, WALLET);
    assert.equal(
      (await call("DELETE", "/me/push/subscriptions", { endpoint: sub.endpoint })).statusCode,
      204,
    );
    assert.equal((await db.select().from(schema.pushSubscriptions)).length, 0);
  });

  it("saves alert settings with stop-losses", async () => {
    const settings = {
      liquidityPulled: true,
      poolMoved: false,
      poolMovePct: 30,
      whaleSells: true,
      whaleMinUsd: 10_000,
      dailyDigest: true,
      digestHourUtc: 8,
      stopLosses: [{ mint: MEME, symbol: "MEME", belowUsd: 500 }],
    };
    assert.equal((await call("PUT", "/me/alerts", settings)).statusCode, 200);
    assert.deepEqual((await call("GET", "/me/alerts")).json(), settings);
    const bad = await call("PUT", "/me/alerts", { ...settings, digestHourUtc: 24 });
    assert.equal(bad.statusCode, 400);
  });

  it("lists the wallet's notifications, newest first", async () => {
    await db.insert(schema.notifications).values([
      { walletAddress: WALLET, kind: "a", title: "old", body: "", createdAt: new Date(1_000) },
      { walletAddress: WALLET, kind: "b", title: "new", body: "", createdAt: new Date(2_000) },
    ]);
    const { items } = (await call("GET", "/me/notifications")).json();
    assert.deepEqual(
      items.map((i: { title: string }) => i.title),
      ["new", "old"],
    );
  });

  it("needs a session for everything under /me", async () => {
    assert.equal((await app.inject({ url: "/me/alerts" })).statusCode, 401);
  });
});
