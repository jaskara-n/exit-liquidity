import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import type { CoinGeckoClient, Pool, TokenMarket } from "@exit-liquidity/coingecko";
import * as schema from "@exit-liquidity/db";
import {
  DEFAULT_PROGRAM_ID,
  decodePlan,
  PLAN_DISCRIMINATOR,
  planAddress,
} from "@exit-liquidity/exit-guard";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { SignJWT } from "jose";

import { buildApp } from "../app.ts";
import { SESSION_COOKIE } from "../auth/session.ts";
import { fakeRedis, fakeRpc, testEnv } from "../test-helpers.ts";

const WALLET = Keypair.generate().publicKey;
const MEME = Keypair.generate().publicKey;
const EXECUTOR = Keypair.generate().publicKey;
const INPUT = Keypair.generate().publicKey;
const PROGRAM = new PublicKey(DEFAULT_PROGRAM_ID);
const PLAN = planAddress(PROGRAM, WALLET, MEME);
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const USDC = "EPjFWJ5vqoSJ8yWzF6mnaDcEdTMGTnPnPdgasnXWRxdt";
const SECRET = "s".repeat(32);

/** What the fake chain holds; tests change it as the wallet "signs". */
const chain = {
  plan: null as Buffer | null,
  delegate: null as string | null,
  delegated: "0",
};

const u64 = (v: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
};

function planAccountData(args: {
  sizeLimit: bigint;
  expiresAt: number;
  parts: { amount: bigint; minOut: bigint }[];
}) {
  const i64 = Buffer.alloc(8);
  i64.writeBigInt64LE(BigInt(args.expiresAt));
  return Buffer.concat([
    PLAN_DISCRIMINATOR,
    WALLET.toBuffer(),
    MEME.toBuffer(),
    new PublicKey(USDC).toBuffer(),
    EXECUTOR.toBuffer(),
    u64(args.sizeLimit),
    u64(0n),
    i64,
    Buffer.from([255, 0, 0]),
    Buffer.alloc(32),
    u64(0n),
    Buffer.from([args.parts.length, 0, 0, 0]),
    ...args.parts.flatMap((p) => [u64(p.amount), u64(p.minOut), Buffer.from([0])]),
  ]);
}

const rpc = await fakeRpc((method, params) => {
  switch (method) {
    case "getAccountInfo": {
      const address = params[0] as string;
      if (address === MEME.toBase58()) {
        return { value: { owner: TOKEN_PROGRAM, lamports: 1, data: ["", "base64"] } };
      }
      if (address === PLAN.toBase58() && chain.plan) {
        return {
          value: {
            owner: DEFAULT_PROGRAM_ID,
            lamports: 1,
            data: [chain.plan.toString("base64"), "base64"],
          },
        };
      }
      return { value: null };
    }
    case "getTokenAccountsByOwner": {
      const filter = params[1] as { programId?: string };
      if (filter.programId !== TOKEN_PROGRAM) return { value: [] };
      return {
        value: [
          {
            pubkey: INPUT.toBase58(),
            account: {
              lamports: 2_039_280,
              data: {
                parsed: {
                  info: {
                    mint: MEME.toBase58(),
                    state: "initialized",
                    ...(chain.delegate
                      ? { delegate: chain.delegate, delegatedAmount: { amount: chain.delegated } }
                      : {}),
                    tokenAmount: { amount: "5000000000", decimals: 6, uiAmountString: "5000" },
                  },
                },
              },
            },
          },
        ],
      };
    }
    case "getLatestBlockhash":
      return {
        value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 999 },
      };
    case "getMinimumBalanceForRentExemption":
      return (params[0] as number) === 165 ? 2_039_280 : 3_751_680;
    case "getFeeForMessage":
      return { value: 5_000 };
    default:
      throw new Error(`unexpected ${method}`);
  }
});

const pool = (reserveUsd: number): Pool => ({
  address: "p1",
  name: "MEME / SOL",
  dex: "raydium",
  baseTokenAddress: MEME.toBase58(),
  quoteTokenAddress: "So11111111111111111111111111111111111111112",
  baseTokenPriceUsd: 0.5,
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

const coingecko = {
  async getTokenMarkets(addresses: readonly string[]) {
    const m: TokenMarket = {
      address: MEME.toBase58(),
      name: "Meme",
      symbol: "MEME",
      decimals: 6,
      imageUrl: null,
      coingeckoCoinId: null,
      priceUsd: 0.5,
      fdvUsd: null,
      marketCapUsd: null,
      liquidityUsd: null,
      volume24hUsd: null,
      totalSupply: null,
      pools: [pool(80_000)],
    };
    return new Map(addresses.filter((a) => a === m.address).map((a) => [a, m]));
  },
  async getTokenPools() {
    return [pool(80_000)];
  },
} as unknown as CoinGeckoClient;

const added: { name: string; data: unknown; opts: { jobId: string; delay: number } }[] = [];
const removed: string[] = [];
const autoQueue = {
  async add(name: string, data: unknown, opts: { jobId: string; delay: number }) {
    added.push({ name, data, opts });
  },
  async getJob(id: string) {
    return added.some((a) => a.opts.jobId === id)
      ? { remove: async () => void removed.push(id) }
      : undefined;
  },
};

const client = new PGlite();
const db = drizzle(client, { schema });
let app: Awaited<ReturnType<typeof buildApp>>;
let cookie: string;

before(async () => {
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../../../packages/db/migrations", import.meta.url)),
  });
  await db.insert(schema.wallets).values({ address: WALLET.toBase58() });
  app = await buildApp({
    env: testEnv({
      SOLANA_RPC_URL: rpc.url,
      SESSION_SECRET: SECRET,
      EXECUTOR_PUBLIC_KEY: EXECUTOR.toBase58(),
    }),
    db: db as never,
    redis: fakeRedis() as never,
    pricesQueue: {} as never,
    autoQueue: autoQueue as never,
    coingecko,
  });
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(WALLET.toBase58())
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

const call = (method: "GET" | "POST", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as never, headers: { cookie } });

const hour = 3_600_000;
const expiresAt = new Date(Date.now() + 48 * hour).toISOString();
const planBody = {
  mint: MEME.toBase58(),
  sizeLimitRaw: "2000000000", // 2,000 MEME
  expiresAt,
  parts: [
    {
      amountRaw: "1000000000",
      lowestPrice: "0.4",
      dueAt: new Date(Date.now() + hour).toISOString(),
    },
    {
      amountRaw: "1000000000",
      lowestPrice: "0.45",
      dueAt: new Date(Date.now() + 2 * hour).toISOString(),
    },
  ],
};

describe("auto mode", () => {
  it("needs a wallet session", async () => {
    const response = await app.inject({ method: "GET", url: "/me/auto" });
    assert.equal(response.statusCode, 401);
  });

  it("asks for the unaudited notice before the first plan", async () => {
    const status = (await call("GET", "/me/auto")).json();
    assert.equal(status.enabled, true);
    assert.equal(status.audited, false);
    assert.equal(status.noticeAcceptedAt, null);
    assert.equal(status.executor, EXECUTOR.toBase58());

    const refused = await call("POST", "/me/plans", planBody);
    assert.equal(refused.statusCode, 403);
    assert.equal(refused.json().error, "notice_required");

    const accepted = await call("POST", "/me/auto/notice");
    assert.equal(accepted.statusCode, 200);
    assert.ok(accepted.json().noticeAcceptedAt);
  });

  it("rejects parts larger than the plan size and parts after the end date", async () => {
    const tooBig = await call("POST", "/me/plans", { ...planBody, sizeLimitRaw: "1500000000" });
    assert.equal(tooBig.statusCode, 400);
    const late = await call("POST", "/me/plans", {
      ...planBody,
      parts: [{ ...planBody.parts[0], dueAt: new Date(Date.now() + 49 * hour).toISOString() }],
    });
    assert.equal(late.statusCode, 400);
  });

  it("builds the plan + permission transaction for the wallet to sign", async () => {
    const response = await call("POST", "/me/plans", planBody);
    assert.equal(response.statusCode, 201, response.body);
    const body = response.json();
    assert.equal(body.plan.status, "awaiting_signature");
    assert.equal(body.plan.planAddress, PLAN.toBase58());
    // 1,000 MEME at 0.4 USDC = 400 USDC; at 0.45 = 450 USDC (6 decimals).
    assert.deepEqual(
      body.plan.parts.map((p: { minOutRaw: string }) => p.minOutRaw),
      ["400000000", "450000000"],
    );
    assert.equal(body.plan.liquidityBaselineUsd, 80_000);
    assert.equal(body.costs.planRentLamports, 3_751_680);
    assert.equal(body.costs.accountRentLamports, 2_039_280);

    const tx = Transaction.from(Buffer.from(body.transaction, "base64"));
    assert.ok(tx.feePayer?.equals(WALLET));
    const [ata, create, approve] = tx.instructions;
    assert.equal(tx.instructions.length, 3);
    assert.equal(ata!.programId.toBase58(), "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
    assert.ok(create!.programId.equals(PROGRAM));
    assert.ok(create!.keys[3]!.pubkey.equals(EXECUTOR));
    // SPL approve_checked (13): delegate is the plan account, amount the plan size.
    assert.equal(approve!.programId.toBase58(), TOKEN_PROGRAM);
    assert.equal(approve!.data[0], 13);
    assert.ok(approve!.keys[0]!.pubkey.equals(INPUT));
    assert.ok(approve!.keys[2]!.pubkey.equals(PLAN));
    assert.equal(approve!.data.readBigUInt64LE(1), 2_000_000_000n);
  });

  it("activates only when the plan on-chain matches, then schedules each part", async () => {
    const { plans } = (await call("GET", "/me/auto")).json();
    const plan = plans[0];
    const sig = "5".repeat(88);

    const early = await call("POST", `/me/plans/${plan.id}/activate`, { signature: sig });
    assert.equal(early.statusCode, 409);
    assert.equal(early.json().error, "not_on_chain");

    const parts = [
      { amount: 1_000_000_000n, minOut: 400_000_000n },
      { amount: 1_000_000_000n, minOut: 450_000_000n },
    ];
    const expires = Math.floor(new Date(expiresAt).getTime() / 1000);
    // A plan with a lower floor than agreed is refused.
    chain.plan = planAccountData({
      sizeLimit: 2_000_000_000n,
      expiresAt: expires,
      parts: [parts[0]!, { ...parts[1]!, minOut: 1n }],
    });
    const mismatch = await call("POST", `/me/plans/${plan.id}/activate`, { signature: sig });
    assert.equal(mismatch.json().error, "plan_mismatch");

    chain.plan = planAccountData({ sizeLimit: 2_000_000_000n, expiresAt: expires, parts });
    assert.equal(decodePlan(chain.plan).parts[1]!.minOut, 450_000_000n);
    const noPermission = await call("POST", `/me/plans/${plan.id}/activate`, { signature: sig });
    assert.equal(noPermission.json().error, "no_permission");

    chain.delegate = PLAN.toBase58();
    chain.delegated = "2000000000";
    const ok = await call("POST", `/me/plans/${plan.id}/activate`, { signature: sig });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().plan.status, "active");
    assert.deepEqual(
      added.map((a) => a.opts.jobId),
      [`part_${plan.id}_0_0`, `part_${plan.id}_1_0`],
    );
    assert.ok(added[0]!.opts.delay > 0.9 * hour && added[0]!.opts.delay <= hour);

    const again = await call("POST", "/me/plans", planBody);
    assert.equal(again.statusCode, 409);
  });

  it("cancel stops the plan at once and returns the close + revoke transaction", async () => {
    const { plans } = (await call("GET", "/me/auto")).json();
    const response = await call("POST", `/me/plans/${plans[0].id}/cancel`);
    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.plan.status, "cancelled");
    assert.ok(body.plan.parts.every((p: { status: string }) => p.status === "cancelled"));
    assert.equal(removed.length, 2);
    const tx = Transaction.from(Buffer.from(body.transaction, "base64"));
    assert.equal(tx.instructions.length, 2);
    assert.ok(tx.instructions[0]!.programId.equals(PROGRAM));
    assert.equal(tx.instructions[1]!.data[0], 5); // SPL revoke

    const [row] = await db
      .select()
      .from(schema.autoPlans)
      .where(eq(schema.autoPlans.id, plans[0].id));
    assert.equal(row!.statusReason, "Cancelled by you.");
  });

  it("removes the permission in one tap", async () => {
    const response = await call("POST", "/me/permissions/revoke", { mint: MEME.toBase58() });
    assert.equal(response.statusCode, 200);
    const tx = Transaction.from(Buffer.from(response.json().transaction, "base64"));
    assert.equal(tx.instructions.length, 1);
    assert.equal(tx.instructions[0]!.data[0], 5);

    chain.delegate = null;
    const none = await call("POST", "/me/permissions/revoke", { mint: MEME.toBase58() });
    assert.equal(none.statusCode, 404);
  });

  it("resumes a paused plan only while the permission is still on Solana", async () => {
    const { plans } = (await call("GET", "/me/auto")).json();
    const id = plans[0].id;
    await db
      .update(schema.autoPlans)
      .set({ status: "paused", statusReason: "Pool liquidity fell 40%", liquidityBaselineUsd: "1" })
      .where(eq(schema.autoPlans.id, id));
    await db
      .update(schema.autoPlanParts)
      .set({ status: "scheduled" })
      .where(eq(schema.autoPlanParts.planId, id));

    const refused = await call("POST", `/me/plans/${id}/resume`);
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().error, "no_permission");

    chain.delegate = PLAN.toBase58();
    chain.delegated = "2000000000";
    added.length = 0;
    const ok = await call("POST", `/me/plans/${id}/resume`);
    assert.equal(ok.statusCode, 200, ok.body);
    const plan = ok.json().plan;
    assert.equal(plan.status, "active");
    assert.equal(plan.statusReason, null);
    // Liquidity is measured from now on.
    assert.equal(plan.liquidityBaselineUsd, 80_000);
    assert.deepEqual(
      added.map((a) => a.opts.jobId),
      [`part_${id}_0_1`, `part_${id}_1_1`],
    );

    const again = await call("POST", `/me/plans/${id}/resume`);
    assert.equal(again.statusCode, 409);
  });
});
