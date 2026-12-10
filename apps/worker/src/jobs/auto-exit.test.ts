import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { before, beforeEach, describe, it } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import type { CoinGeckoClient, Pool } from "@exit-liquidity/coingecko";
import * as schema from "@exit-liquidity/db";
import { DEFAULT_PROGRAM_ID, PLAN_DISCRIMINATOR, planAddress } from "@exit-liquidity/exit-guard";
import type { JupiterClient, SwapInstructions } from "@exit-liquidity/jupiter";
import { ACCOUNT_SIZE, AccountLayout, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import { executePart, watchPlans, type AutoDeps } from "./auto-exit.ts";

const PROGRAM = new PublicKey(DEFAULT_PROGRAM_ID);
const WALLET = Keypair.generate().publicKey;
const MINT = Keypair.generate().publicKey;
const INPUT = Keypair.generate().publicKey;
const OUTPUT = Keypair.generate().publicKey;
const USDC = "EPjFWJ5vqoSJ8yWzF6mnaDcEdTMGTnPnPdgasnXWRxdt";
const PLAN = planAddress(PROGRAM, WALLET, MINT);
const executor = Keypair.generate();

const swapIxs: SwapInstructions = {
  computeBudgetInstructions: [
    { programId: "ComputeBudget111111111111111111111111111111", accounts: [], data: "AsBcAAA=" },
  ],
  setupInstructions: [],
  swapInstruction: {
    programId: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
    accounts: [{ pubkey: executor.publicKey.toBase58(), isSigner: true, isWritable: true }],
    data: "AQ==",
  },
  cleanupInstruction: null,
  addressLookupTableAddresses: [],
};

// --- processor, against PGlite (real Postgres in WASM) and a fake chain ---

const client = new PGlite();
const db = drizzle(client, { schema });

const u64 = (v: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
};
function planData(executed: boolean[]) {
  const i64 = Buffer.alloc(8);
  i64.writeBigInt64LE(BigInt(Math.floor(Date.now() / 1000) + 86_400));
  return Buffer.concat([
    PLAN_DISCRIMINATOR,
    WALLET.toBuffer(),
    MINT.toBuffer(),
    new PublicKey(USDC).toBuffer(),
    executor.publicKey.toBuffer(),
    u64(2_000_000_000n),
    u64(0n),
    i64,
    Buffer.from([255, 0, 0]),
    Buffer.alloc(32),
    u64(0n),
    Buffer.from([executed.length, 0, 0, 0]),
    ...executed.flatMap((e) => [u64(1_000_000_000n), u64(400_000_000n), Buffer.from([e ? 1 : 0])]),
  ]);
}
function tokenAccountData(delegate: PublicKey | null) {
  const data = Buffer.alloc(ACCOUNT_SIZE);
  AccountLayout.encode(
    {
      mint: MINT,
      owner: WALLET,
      amount: 5_000_000_000n,
      delegateOption: delegate ? 1 : 0,
      delegate: delegate ?? PublicKey.default,
      state: 1,
      isNativeOption: 0,
      isNative: 0n,
      delegatedAmount: delegate ? 2_000_000_000n : 0n,
      closeAuthorityOption: 0,
      closeAuthority: PublicKey.default,
    },
    data,
  );
  return data;
}

const state = {
  liquidityUsd: 100_000,
  quoteOut: "450000000",
  delegate: PLAN as PublicKey | null,
  sendErr: null as unknown,
  sent: [] as VersionedTransaction[],
};

const connection = {
  async getMultipleAccountsInfo(keys: PublicKey[]) {
    return keys.map((k) => {
      if (k.equals(PLAN)) {
        return { owner: PROGRAM, data: planData([false, false]), lamports: 1, executable: false };
      }
      if (k.equals(INPUT)) {
        return {
          owner: TOKEN_PROGRAM_ID,
          data: tokenAccountData(state.delegate),
          lamports: 1,
          executable: false,
        };
      }
      return null;
    });
  },
  async getLatestBlockhash() {
    return { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 };
  },
  async getAddressLookupTable() {
    return { value: null };
  },
  async sendRawTransaction(raw: Uint8Array) {
    state.sent.push(VersionedTransaction.deserialize(raw));
    return "sig".padEnd(88, "1");
  },
  async getSignatureStatuses() {
    return { value: [{ confirmationStatus: "confirmed", err: state.sendErr }] };
  },
  async getBlockHeight() {
    return 50;
  },
  async getTransaction() {
    return {
      transaction: { message: { staticAccountKeys: [executor.publicKey, OUTPUT] } },
      meta: {
        loadedAddresses: { writable: [], readonly: [] },
        preTokenBalances: [{ accountIndex: 1, uiTokenAmount: { amount: "0" } }],
        postTokenBalances: [{ accountIndex: 1, uiTokenAmount: { amount: "451000000" } }],
      },
    };
  },
};

const pool = (reserveUsd: number) =>
  ({
    address: "p",
    baseTokenAddress: MINT.toBase58(),
    quoteTokenAddress: USDC,
    reserveUsd,
  }) as Pool;

const queued: string[] = [];
const deps: AutoDeps = {
  db: db as never,
  coingecko: {
    async getTokenPools() {
      return [pool(state.liquidityUsd)];
    },
  } as unknown as CoinGeckoClient,
  jupiter: {
    async quote() {
      return { outAmount: state.quoteOut } as never;
    },
    async swap() {
      throw new Error("unused");
    },
    async swapInstructions() {
      return swapIxs;
    },
  } satisfies JupiterClient,
  connection: connection as never,
  executor,
  programId: PROGRAM,
  queue: {
    async add(_name: string, _data: unknown, opts: { jobId: string }) {
      queued.push(opts.jobId);
    },
  } as never,
  log: () => undefined,
};

let planId: string;

before(async () => {
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../../../../packages/db/migrations", import.meta.url)),
  });
  await db.insert(schema.wallets).values({ address: WALLET.toBase58() });
});

beforeEach(async () => {
  Object.assign(state, {
    liquidityUsd: 100_000,
    quoteOut: "450000000",
    delegate: PLAN,
    sendErr: null,
    sent: [],
  });
  queued.length = 0;
  await db.delete(schema.autoPlans);
  await db.delete(schema.notifications);
  const [plan] = await db
    .insert(schema.autoPlans)
    .values({
      walletAddress: WALLET.toBase58(),
      mint: MINT.toBase58(),
      symbol: "MEME",
      decimals: 6,
      outputMint: USDC,
      planAddress: PLAN.toBase58(),
      ownerInputAccount: INPUT.toBase58(),
      ownerOutputAccount: OUTPUT.toBase58(),
      sizeLimitRaw: "2000000000",
      expiresAt: new Date(Date.now() + 86_400_000),
      status: "active",
      liquidityBaselineUsd: "100000",
    })
    .returning();
  planId = plan!.id;
  await db.insert(schema.autoPlanParts).values(
    [0, 1].map((i) => ({
      planId,
      partIndex: i,
      amountRaw: "1000000000",
      minOutRaw: "400000000",
      lowestPrice: "0.4",
      dueAt: new Date(),
    })),
  );
});

const planRow = async () =>
  (await db.select().from(schema.autoPlans).where(eq(schema.autoPlans.id, planId)))[0]!;
const partRow = async (i: number) =>
  (
    await db.select().from(schema.autoPlanParts).where(eq(schema.autoPlanParts.planId, planId))
  ).filter((p) => p.partIndex === i)[0]!;
const notes = async () => db.select().from(schema.notifications);

describe("auto part processor", () => {
  it("sells a due part and records what the wallet received", async () => {
    assert.equal(await executePart(deps, planId, 0), "sold");
    const part = await partRow(0);
    assert.equal(part.status, "done");
    assert.equal(part.outRaw, "451000000");
    assert.equal(state.sent.length, 1);
    assert.ok(
      state.sent[0]!.signatures[0]!.some((b) => b !== 0),
      "signed by the executor",
    );
    assert.equal((await notes())[0]!.kind, "plan_part_sold");
    assert.equal((await planRow()).status, "active", "one part still to go");
  });

  it("pauses and notifies when pool liquidity dropped more than 30%", async () => {
    state.liquidityUsd = 69_000;
    assert.equal(await executePart(deps, planId, 0), "paused");
    const plan = await planRow();
    assert.equal(plan.status, "paused");
    assert.match(plan.statusReason!, /fell 31%/);
    assert.equal((await notes())[0]!.kind, "plan_paused");
    assert.equal(state.sent.length, 0);
  });

  it("does not sell while Jupiter quotes below the lowest price, and tries again later", async () => {
    state.quoteOut = "399999999";
    assert.equal(await executePart(deps, planId, 0), "waiting_price");
    const part = await partRow(0);
    assert.equal(part.status, "waiting_price");
    assert.equal(part.attempts, 1);
    assert.deepEqual(queued, [`part_${planId}_0_1`]);
    assert.equal(state.sent.length, 0);
  });

  it("treats a sale the program blocked below the floor as waiting for price", async () => {
    state.sendErr = { InstructionError: [4, { Custom: 6011 }] };
    assert.equal(await executePart(deps, planId, 0), "waiting_price");
    assert.match((await partRow(0)).lastError!, /program blocked/);
  });

  it("does not mistake a swap error code for an exit-guard error", async () => {
    state.sendErr = { InstructionError: [3, { Custom: 6011 }] };
    assert.equal(await executePart(deps, planId, 0), "retry");
    assert.equal((await partRow(0)).status, "scheduled");
  });

  it("stops when the wallet removed the permission", async () => {
    state.delegate = null;
    assert.equal(await executePart(deps, planId, 0), "permission_removed");
    assert.equal((await planRow()).status, "permission_removed");
    assert.equal((await partRow(1)).status, "cancelled");
  });

  it("skips parts of a cancelled plan", async () => {
    await db
      .update(schema.autoPlans)
      .set({ status: "cancelled" })
      .where(eq(schema.autoPlans.id, planId));
    assert.equal(await executePart(deps, planId, 0), "skipped");
    assert.equal(state.sent.length, 0);
  });

  it("watch-plans pauses active plans whose liquidity was pulled", async () => {
    state.liquidityUsd = 10_000;
    assert.deepEqual(await watchPlans(deps), { checked: 1, paused: 1 });
    assert.equal((await planRow()).status, "paused");
  });
});

describe("auto part processor: errors and cancels", () => {
  const throwing = (message: string): AutoDeps => ({
    ...deps,
    jupiter: {
      ...deps.jupiter,
      async quote() {
        throw new Error(message);
      },
    },
  });

  it("schedules the part again when Jupiter or the RPC throws, instead of leaving it stuck", async () => {
    assert.equal(await executePart(throwing("no route"), planId, 0), "retry");
    const part = await partRow(0);
    assert.equal(part.status, "scheduled");
    assert.equal(part.errors, 1);
    assert.match(part.lastError!, /no route/);
    assert.deepEqual(queued, [`part_${planId}_0_1`]);
  });

  it("does not count waiting for the price as an error", async () => {
    state.quoteOut = "1";
    for (let i = 0; i < 6; i++) await executePart(deps, planId, 0);
    const part = await partRow(0);
    assert.equal(part.status, "waiting_price");
    assert.equal(part.errors, 0);
    assert.equal(part.attempts, 6);
  });

  it("fails a part after five errors and tells the wallet", async () => {
    for (let i = 0; i < 5; i++) await executePart(throwing("rpc down"), planId, 0);
    assert.equal((await partRow(0)).status, "failed");
    assert.ok((await notes()).some((n) => n.kind === "plan_part_failed"));
  });

  it("does not send when the plan was cancelled while the sale was being built", async () => {
    const cancelling: AutoDeps = {
      ...deps,
      jupiter: {
        ...deps.jupiter,
        async swapInstructions(request) {
          await db
            .update(schema.autoPlans)
            .set({ status: "cancelled" })
            .where(eq(schema.autoPlans.id, planId));
          return deps.jupiter.swapInstructions(request);
        },
      },
    };
    assert.equal(await executePart(cancelling, planId, 0), "skipped");
    assert.equal(state.sent.length, 0);
  });
});
