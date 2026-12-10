import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, describe, it } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import type { CoinGeckoClient, Pool, TokenMarket, Trade } from "@exit-liquidity/coingecko";
import * as schema from "@exit-liquidity/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import { sendPushes, watchHoldings, type PushSender } from "./holding-alerts.ts";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const MEME = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const SOL = "So11111111111111111111111111111111111111112";

// --- a fake Solana RPC: the wallet holds 10,000 MEME and no SOL ---
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const { id, method, params } = JSON.parse(body) as {
      id: number;
      method: string;
      params: unknown[];
    };
    let result: unknown;
    if (method === "getBalance") result = { value: 0 };
    else if (method === "getTokenAccountsByOwner") {
      const programId = (params[1] as { programId: string }).programId;
      result = {
        value: programId.startsWith("Tokenz")
          ? []
          : [
              {
                pubkey: "acct",
                account: {
                  lamports: 2_039_280,
                  data: {
                    parsed: {
                      info: {
                        mint: MEME,
                        state: "initialized",
                        tokenAmount: {
                          amount: "10000000000",
                          decimals: 6,
                          uiAmountString: "10000",
                        },
                      },
                    },
                  },
                },
              },
            ],
      };
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
});
let rpcUrl = "";

// --- CoinGecko: one MEME/SOL pool; tests change its liquidity, move and trades ---
const cg = {
  reserveUsd: 40_000,
  change1h: 0 as number | null,
  trades: [] as Trade[],
  listed: true,
  tradesFail: false,
};
const pool = (): Pool => ({
  address: "pool1",
  name: "MEME / SOL",
  dex: "raydium",
  baseTokenAddress: MEME,
  quoteTokenAddress: SOL,
  baseTokenPriceUsd: 1,
  quoteTokenPriceUsd: 150,
  reserveUsd: cg.reserveUsd,
  feePct: null,
  volume24hUsd: null,
  volume1hUsd: null,
  priceChange24hPct: null,
  priceChange1hPct: cg.change1h,
  transactions24h: null,
  transactions1h: null,
  lockedLiquidityPct: null,
  createdAt: null,
});
const coingecko = {
  async getTokenMarkets(addresses: readonly string[]) {
    const m: TokenMarket = {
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
      pools: [pool()],
    };
    return new Map(cg.listed && addresses.includes(MEME) ? [[MEME, m]] : []);
  },
  async getPoolTrades() {
    if (cg.tradesFail) throw new Error("429 Too Many Requests");
    return cg.trades;
  },
} as unknown as CoinGeckoClient;

const client = new PGlite();
const db = drizzle(client, { schema });
let clock = new Date("2026-12-10T10:00:00Z");
const deps = () => ({
  db: db as never,
  coingecko,
  rpcUrl,
  log: () => undefined,
  now: () => clock,
});
const kinds = async () => (await db.select().from(schema.notifications)).map((n) => n.kind).sort();

before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  rpcUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../../../packages/db/migrations", import.meta.url)),
  });
  await db.insert(schema.wallets).values({ address: WALLET });
});
after(async () => {
  server.close();
  await client.close();
});
beforeEach(async () => {
  Object.assign(cg, {
    reserveUsd: 40_000,
    change1h: 0,
    trades: [],
    listed: true,
    tradesFail: false,
  });
  clock = new Date("2026-12-10T10:00:00Z");
  await db.delete(schema.notifications);
  await db.delete(schema.valueSnapshots);
  await db.delete(schema.alertMarks);
  await db.delete(schema.alertSettings);
  await db.insert(schema.alertSettings).values({
    walletAddress: WALLET,
    digestHourUtc: 3,
    stopLosses: [],
  });
});

describe("watch holdings", () => {
  it("records shown and real value, with no alerts on a quiet market", async () => {
    assert.deepEqual(await watchHoldings(deps()), { wallets: 1, fired: 0 });
    const [snap] = await db.select().from(schema.valueSnapshots);
    assert.equal(Number(snap!.shownUsd), 10_000);
    // $10,000 into $20,000 of token-side depth returns $6,666.67.
    assert.equal(Number(snap!.realUsd), 6666.67);
    assert.equal(snap!.tokens[MEME]!.liquidityUsd, 40_000);
  });

  it("alerts once when liquidity is pulled, then waits out the cooldown", async () => {
    await watchHoldings(deps());
    cg.reserveUsd = 20_000;
    clock = new Date("2026-12-10T10:15:00Z");
    await watchHoldings(deps());
    assert.deepEqual(await kinds(), ["liquidity_pulled"]);
    const [n] = await db.select().from(schema.notifications);
    assert.match(n!.body, /fell 50%/);

    // Same drop compared with the last snapshot is gone, and the mark blocks repeats.
    cg.reserveUsd = 9_000;
    clock = new Date("2026-12-10T10:30:00Z");
    await watchHoldings(deps());
    assert.deepEqual(await kinds(), ["liquidity_pulled"]);
  });

  it("alerts on a pool move, whale sells and a crossed stop-loss", async () => {
    await db.update(schema.alertSettings).set({
      stopLosses: [{ mint: MEME, symbol: "MEME", belowUsd: 7_000 }],
      whaleMinUsd: 5_000,
    });
    cg.change1h = -31;
    cg.trades = [
      {
        txHash: "t1",
        kind: "sell",
        fromAddress: "whale",
        volumeUsd: 12_000,
        blockTimestamp: "2026-12-10T09:50:00Z",
        baseTokenAmount: 12_000,
        priceUsd: 1,
      },
      {
        txHash: "t0",
        kind: "buy",
        fromAddress: "buyer",
        volumeUsd: 9_000,
        blockTimestamp: "2026-12-10T09:55:00Z",
        baseTokenAmount: 9_000,
        priceUsd: 1,
      },
    ];
    await watchHoldings(deps());
    assert.deepEqual(await kinds(), ["pool_moved", "stop_loss", "whale_sells"]);
    const whale = (await db.select().from(schema.notifications)).find(
      (n) => n.kind === "whale_sells",
    );
    assert.match(whale!.title, /\$12,000/);
  });

  it("sends the daily digest at the chosen hour, once a day", async () => {
    clock = new Date("2026-12-10T03:05:00Z");
    await watchHoldings(deps());
    clock = new Date("2026-12-10T03:20:00Z");
    await watchHoldings(deps());
    assert.deepEqual(await kinds(), ["daily_digest"]);
  });
});

describe("send pushes", () => {
  it("delivers new notifications and forgets devices the push service dropped", async () => {
    await db.insert(schema.pushSubscriptions).values([
      { endpoint: "https://push.example/ok", walletAddress: WALLET, p256dh: "k", auth: "a" },
      { endpoint: "https://push.example/gone", walletAddress: WALLET, p256dh: "k", auth: "a" },
    ]);
    await db.insert(schema.notifications).values({
      walletAddress: WALLET,
      kind: "pool_moved",
      title: "MEME down 31%",
      body: "…",
      url: "/exit/x",
      createdAt: clock,
    });
    const delivered: string[] = [];
    const push: PushSender = {
      async send(sub, payload) {
        if (sub.endpoint.endsWith("gone"))
          throw Object.assign(new Error("gone"), { statusCode: 410 });
        delivered.push(JSON.parse(payload).title);
      },
    };
    assert.deepEqual(await sendPushes(deps(), push), { sent: 1 });
    assert.deepEqual(delivered, ["MEME down 31%"]);
    const subs = await db.select().from(schema.pushSubscriptions);
    assert.deepEqual(
      subs.map((s) => s.endpoint),
      ["https://push.example/ok"],
    );
    assert.deepEqual(await sendPushes(deps(), push), { sent: 0 }, "not pushed twice");
  });

  it("retries a notification when every device failed for a passing reason", async () => {
    await db.delete(schema.pushSubscriptions);
    await db.insert(schema.pushSubscriptions).values({
      endpoint: "https://push.example/busy",
      walletAddress: WALLET,
      p256dh: "k",
      auth: "a",
    });
    await db.insert(schema.notifications).values({
      walletAddress: WALLET,
      kind: "stop_loss",
      title: "MEME real value below $7,000",
      body: "…",
      url: "/exit/x",
      data: { mint: MEME },
      createdAt: clock,
    });
    let busy = true;
    const payloads: { tag: string }[] = [];
    const push: PushSender = {
      async send(_sub, payload) {
        if (busy) throw Object.assign(new Error("busy"), { statusCode: 503 });
        payloads.push(JSON.parse(payload));
      },
    };
    assert.deepEqual(await sendPushes(deps(), push), { sent: 0 });
    busy = false;
    assert.deepEqual(await sendPushes(deps(), push), { sent: 1 });
    assert.equal(payloads[0]!.tag, `stop_loss:${MEME}`);
    assert.equal((await db.select().from(schema.pushSubscriptions)).length, 1);
  });
});

describe("watch holdings, review fixes", () => {
  it("alerts when liquidity is drained a little at a time", async () => {
    await watchHoldings(deps());
    for (const [reserve, at] of [
      [32_000, "10:15"],
      [25_000, "10:30"],
    ] as const) {
      cg.reserveUsd = reserve;
      clock = new Date(`2026-12-10T${at}:00Z`);
      await watchHoldings(deps());
    }
    // 40k → 32k (−20%) → 25k (−22% from the last check, but −37.5% from the high).
    assert.deepEqual(await kinds(), ["liquidity_pulled"]);
  });

  it("ignores value points the API recorded when comparing", async () => {
    await watchHoldings(deps());
    cg.reserveUsd = 20_000;
    // The user opened their value history after the pull: an "api" point at the new level.
    await db.insert(schema.valueSnapshots).values({
      walletAddress: WALLET,
      shownUsd: "10000",
      realUsd: "5000",
      tokens: { [MEME]: { shownUsd: 10_000, realUsd: 5_000, liquidityUsd: 20_000, priceUsd: 1 } },
      source: "api",
      takenAt: new Date("2026-12-10T10:10:00Z"),
    });
    clock = new Date("2026-12-10T10:15:00Z");
    await watchHoldings(deps());
    assert.deepEqual(await kinds(), ["liquidity_pulled"]);
  });

  it("sends one whale alert per token, and not for the wallet's own sales", async () => {
    await db.update(schema.alertSettings).set({ whaleMinUsd: 5_000 });
    const sale = (txHash: string, fromAddress: string, at: string): Trade => ({
      txHash,
      kind: "sell",
      fromAddress,
      volumeUsd: 8_000,
      blockTimestamp: at,
      baseTokenAmount: 8_000,
      priceUsd: 1,
    });
    cg.trades = [sale("own", WALLET, "2026-12-10T09:50:00Z")];
    await watchHoldings(deps());
    assert.deepEqual(await kinds(), []);
    cg.trades = [sale("w1", "whale", "2026-12-10T10:05:00Z")];
    clock = new Date("2026-12-10T10:15:00Z");
    await watchHoldings(deps());
    cg.trades = [sale("w2", "whale", "2026-12-10T10:20:00Z")];
    clock = new Date("2026-12-10T10:30:00Z");
    await watchHoldings(deps());
    assert.deepEqual(await kinds(), ["whale_sells"]);
  });

  it("still checks stop-losses when the trades lookup fails", async () => {
    await db.update(schema.alertSettings).set({
      stopLosses: [{ mint: MEME, symbol: "MEME", belowUsd: 7_000 }],
    });
    cg.tradesFail = true;
    await watchHoldings(deps());
    assert.deepEqual(await kinds(), ["stop_loss"]);
  });

  it("alerts when a held token is no longer priced at all", async () => {
    await db.update(schema.alertSettings).set({
      stopLosses: [{ mint: MEME, symbol: "MEME", belowUsd: 100 }],
    });
    await watchHoldings(deps());
    cg.listed = false;
    clock = new Date("2026-12-10T10:15:00Z");
    await watchHoldings(deps());
    assert.deepEqual(await kinds(), ["liquidity_pulled", "stop_loss"]);
    const pulled = (await db.select().from(schema.notifications)).find(
      (n) => n.kind === "liquidity_pulled",
    );
    assert.match(pulled!.body, /no longer lists a price/);
  });
});
