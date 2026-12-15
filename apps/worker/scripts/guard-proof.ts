/**
 * Runs a real auto-mode plan through the exit-guard program on a cluster with a real
 * Orca Whirlpool pool, using the app's own code paths end to end:
 *
 *   API  POST /me/plans            -> wallet signs create_plan + approve, sent on-chain
 *   API  POST /me/plans/:id/activate
 *   worker executePart(part 0)     -> execute_part, Orca swap, finish_part: SOLD
 *   worker executePart(part 1)     -> lowest price above the pool: REJECTED on-chain
 *                                     (BelowLowestPrice; sent with the quote pre-check off)
 *   API  POST /me/permissions/revoke -> wallet signs: the permission is removed in one tap
 *   API  POST /me/plans/:id/cancel   -> wallet signs: the plan account is closed
 *   API  POST /me/plans with the guard pointed at mainnet -> refused (no mainnet program)
 *
 * Usage (from the repo root):
 *   node apps/worker/scripts/guard-proof.ts --network devnet \
 *     --rpc https://api.devnet.solana.com --program <EXIT_GUARD_PROGRAM_ID> \
 *     --funder anchor/target/devnet/deployer.json [--keys anchor/target/devnet] \
 *     [--out anchor/proof/devnet.json]
 *
 * The funder pays for everything (test mints, the Orca pool and its liquidity, small SOL
 * transfers to the throwaway owner and executor keys). On --network localnet it is
 * airdropped. The Postgres is in-process (PGlite) with the real migrations; Redis and the
 * job queue are in-memory stand-ins, since each part is run directly here.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { PGlite } from "@electric-sql/pglite";
import * as schema from "@exit-liquidity/db";
import { exitGuardError } from "@exit-liquidity/exit-guard";
import {
  createSplashPoolInstructions,
  fetchSplashPool,
  openFullRangePositionInstructions,
  orderMints,
} from "@orca-so/whirlpools";
import { WhirlpoolDeployment } from "@orca-so/whirlpools-client";
import {
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  type Instruction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type TransactionSigner,
} from "@solana/kit";
import {
  createMint,
  getAccount,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { SignJWT } from "jose";

import { buildApp } from "../../api/src/app.ts";
import { SESSION_COOKIE } from "../../api/src/auth/session.ts";
import { createGuardCheck, guardConfig } from "../../api/src/lib/guard.ts";
import { fakeRedis } from "../../api/src/test-helpers.ts";
import type { Env as ApiEnv } from "../../api/src/env.ts";
import { executePart, type AutoDeps } from "../src/jobs/auto-exit.ts";
import { orcaSwap } from "../src/jobs/swap.ts";

const { values: args } = parseArgs({
  options: {
    network: { type: "string" },
    rpc: { type: "string" },
    program: { type: "string" },
    funder: { type: "string" },
    keys: { type: "string" },
    out: { type: "string" },
    "mainnet-rpc": { type: "string", default: "https://api.mainnet-beta.solana.com" },
  },
});
const network = args.network as "devnet" | "localnet";
if (network !== "devnet" && network !== "localnet") throw new Error("--network devnet|localnet");
if (!args.rpc || !args.program || !args.funder) throw new Error("--rpc, --program, --funder");
const rpcUrl = args.rpc;
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const keysDir = resolve(args.keys ?? join(repo, "anchor/target", network));
const outFile = resolve(args.out ?? join(repo, "anchor/proof", `${network}.json`));
mkdirSync(keysDir, { recursive: true });
mkdirSync(dirname(outFile), { recursive: true });

const connection = new Connection(rpcUrl, "confirmed");
const rpc = createSolanaRpc(rpcUrl);
const programId = new PublicKey(args.program);
const explorer = (kind: "tx" | "address", v: string) =>
  network === "localnet"
    ? `https://explorer.solana.com/${kind}/${v}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl)}`
    : `https://explorer.solana.com/${kind}/${v}?cluster=${network}`;

function loadKey(file: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
}
function keyAt(name: string): Keypair {
  const file = join(keysDir, `${name}.json`);
  if (existsSync(file)) return loadKey(file);
  const k = Keypair.generate();
  writeFileSync(file, JSON.stringify(Array.from(k.secretKey)), { mode: 0o600 });
  return k;
}

const proof: Record<string, unknown> = { network, rpc: rpcUrl, programId: programId.toBase58() };
const step = (name: string, detail: Record<string, unknown>) => {
  proof[name] = detail;
  console.log(`ok - ${name}: ${JSON.stringify(detail)}`);
};
const save = () => writeFileSync(outFile, `${JSON.stringify(proof, null, 2)}\n`);

async function waitFor(signature: string) {
  for (let i = 0; i < 90; i++) {
    const { value } = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });
    const s = value[0];
    if (s?.err) throw new Error(`${signature} failed: ${JSON.stringify(s.err)}`);
    if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") return;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`${signature} did not confirm`);
}

async function sendKit(payer: TransactionSigner, instructions: Instruction[]) {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const signed = await signTransactionMessageWithSigners(message);
  const signature = await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  await waitFor(signature);
  return signature;
}

/** Signs an unsigned legacy transaction from the API with the wallet and sends it. */
async function walletSigns(base64: string, wallet: Keypair) {
  const tx = Transaction.from(Buffer.from(base64, "base64"));
  tx.partialSign(wallet);
  const signature = await connection.sendRawTransaction(tx.serialize(), {
    preflightCommitment: "confirmed",
  });
  await waitFor(signature);
  return signature;
}

// ---- 0. Keys and SOL -------------------------------------------------------------------
const funder = loadKey(resolve(args.funder));
const owner = keyAt("owner");
const executor = keyAt("executor");
if (network === "localnet") {
  const sig = await connection.requestAirdrop(funder.publicKey, 20 * LAMPORTS_PER_SOL);
  await waitFor(sig);
}
const fund = async (to: PublicKey, sol: number) => {
  const have = await connection.getBalance(to);
  const want = Math.round(sol * LAMPORTS_PER_SOL);
  if (have >= want) return;
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: to, lamports: want - have }),
  );
  const sig = await connection.sendTransaction(tx, [funder]);
  await waitFor(sig);
};
await fund(owner.publicKey, 0.05);
await fund(executor.publicKey, 0.05);
step("keys", {
  funder: funder.publicKey.toBase58(),
  owner: owner.publicKey.toBase58(),
  executor: executor.publicKey.toBase58(),
});

// ---- 1. Test token, test USDC and a real Orca Whirlpool pool ---------------------------
const DECIMALS = 6;
const UNIT = 10n ** BigInt(DECIMALS);
const POOL_PRICE = 0.5; // tUSDC per TEST
const testMint = await createMint(connection, funder, funder.publicKey, null, DECIMALS);
const usdcMint = await createMint(connection, funder, funder.publicKey, null, DECIMALS);
const funderTest = await getOrCreateAssociatedTokenAccount(
  connection,
  funder,
  testMint,
  funder.publicKey,
);
const funderUsdc = await getOrCreateAssociatedTokenAccount(
  connection,
  funder,
  usdcMint,
  funder.publicKey,
);
const ownerTest = await getOrCreateAssociatedTokenAccount(
  connection,
  funder,
  testMint,
  owner.publicKey,
);
await mintTo(connection, funder, testMint, funderTest.address, funder, 100_000n * UNIT);
await mintTo(connection, funder, usdcMint, funderUsdc.address, funder, 50_000n * UNIT);
await mintTo(connection, funder, testMint, ownerTest.address, funder, 1_000n * UNIT);
step("tokens", {
  test: testMint.toBase58(),
  testUsdc: usdcMint.toBase58(),
  ownerHolds: "1000 TEST",
});

const funderSigner = await createKeyPairSignerFromBytes(funder.secretKey);
const [mintA, mintB] = orderMints(address(testMint.toBase58()), address(usdcMint.toBase58()));
const testIsA = mintA === testMint.toBase58();
const deployment = WhirlpoolDeployment.devnet;
const created = await createSplashPoolInstructions(rpc, mintA, mintB, {
  initialPrice: testIsA ? POOL_PRICE : 1 / POOL_PRICE,
  funder: funderSigner,
  whirlpoolDeployment: deployment,
});
const poolSig = await sendKit(funderSigner, created.instructions);
const position = await openFullRangePositionInstructions(
  rpc,
  created.poolAddress,
  {
    tokenMaxA: (testIsA ? 20_000n : 10_000n) * UNIT,
    tokenMaxB: (testIsA ? 10_000n : 20_000n) * UNIT,
  },
  { funder: funderSigner, whirlpoolDeployment: deployment, slippageToleranceBps: 500 },
);
const liquiditySig = await sendKit(funderSigner, position.instructions);
const pool = await fetchSplashPool(rpc, mintA, mintB, deployment);
step("orcaPool", {
  whirlpoolProgram: deployment.programId,
  pool: created.poolAddress,
  price: pool.initialized ? (testIsA ? pool.price : 1 / pool.price) : null,
  createTx: poolSig,
  addLiquidityTx: liquiditySig,
  links: [
    explorer("address", created.poolAddress),
    explorer("tx", poolSig),
    explorer("tx", liquiditySig),
  ],
});
save();

// ---- 2. The app: API (real routes, PGlite Postgres) and the worker's part runner ------
const client = new PGlite();
const db = drizzle(client, { schema });
await migrate(db, {
  migrationsFolder: join(repo, "packages/db/migrations"),
});
await db.insert(schema.wallets).values({ address: owner.publicKey.toBase58() });
const queued: unknown[] = [];
const autoQueue = { add: async (...a: unknown[]) => queued.push(a), getJob: async () => null };
const noCoinGecko = new Proxy({} as never, {
  get: (_, p) => () => {
    throw new Error(`CoinGecko ${String(p)} must not be called for a devnet plan`);
  },
});
const SECRET = "p".repeat(32);
const env = (guard: Partial<ApiEnv>): ApiEnv => ({
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: 0,
  DATABASE_URL: "pglite",
  REDIS_URL: "memory",
  WEB_ORIGIN: "http://localhost:3000",
  COINGECKO_API_KEY: "unused",
  COINGECKO_API_PLAN: "demo",
  SOLANA_NETWORK: "mainnet-beta",
  SOLANA_RPC_URL: args["mainnet-rpc"]!,
  SESSION_SECRET: SECRET,
  EXECUTOR_PUBLIC_KEY: executor.publicKey.toBase58(),
  EXIT_GUARD_PROGRAM_ID: programId.toBase58(),
  ...guard,
});
const guardEnv = env({
  EXIT_GUARD_NETWORK: network,
  EXIT_GUARD_RPC_URL: rpcUrl,
  EXIT_GUARD_OUTPUT_MINT: usdcMint.toBase58(),
});
const app = await buildApp({
  env: guardEnv,
  db: db as never,
  redis: fakeRedis() as never,
  pricesQueue: {} as never,
  autoQueue: autoQueue as never,
  coingecko: noCoinGecko,
  guardCheck: createGuardCheck(guardConfig(guardEnv)),
});
const token = await new SignJWT({})
  .setProtectedHeader({ alg: "HS256" })
  .setSubject(owner.publicKey.toBase58())
  .setIssuedAt()
  .setExpirationTime("1h")
  .sign(new TextEncoder().encode(SECRET));
const cookie = `${SESSION_COOKIE}=${token}`;
async function call(a: typeof app, method: "GET" | "POST", url: string, payload?: unknown) {
  const res = await a.inject({ method, url, headers: { cookie }, payload: payload as never });
  const body = res.json() as Record<string, unknown>;
  if (res.statusCode >= 400) throw new Error(`${method} ${url} -> ${res.statusCode} ${res.body}`);
  return body;
}

const info = await call(app, "GET", "/me/auto");
if (!info.enabled) throw new Error(`auto mode disabled: ${String(info.disabledReason)}`);
await call(app, "POST", "/me/auto/notice");

// Three parts of 100 TEST. Pool pays ~0.5 tUSDC per TEST.
//   part 0: lowest 0.40 -> goes through
//   part 1: lowest 0.90 -> the pool pays less: rejected on-chain
//   part 2: lowest 0.40 -> left for the permission-removal check
const now = Date.now();
const due = new Date(now).toISOString();
const createdPlan = (await call(app, "POST", "/me/plans", {
  mint: testMint.toBase58(),
  sizeLimitRaw: (300n * UNIT).toString(),
  expiresAt: new Date(now + 86_400_000).toISOString(),
  parts: [
    { amountRaw: (100n * UNIT).toString(), lowestPrice: "0.4", dueAt: due },
    { amountRaw: (100n * UNIT).toString(), lowestPrice: "0.9", dueAt: due },
    { amountRaw: (100n * UNIT).toString(), lowestPrice: "0.4", dueAt: due },
  ],
})) as { plan: { id: string; planAddress: string }; transaction: string };
const createSig = await walletSigns(createdPlan.transaction, owner);
await call(app, "POST", `/me/plans/${createdPlan.plan.id}/activate`, { signature: createSig });
const planId = createdPlan.plan.id;
step("planCreated", {
  plan: createdPlan.plan.planAddress,
  tx: createSig,
  links: [explorer("tx", createSig), explorer("address", createdPlan.plan.planAddress)],
});
save();

const failures: { signature?: string; exitGuardError?: string | null; error?: string }[] = [];
const deps: AutoDeps = {
  db: db as never,
  coingecko: noCoinGecko,
  jupiter: noCoinGecko,
  swap: orcaSwap({ rpcUrl, label: `Orca (${network})` }),
  sendBelowFloor: true,
  connection,
  executor,
  programId,
  queue: autoQueue as never,
  log: (level, msg, fields = {}) => {
    if (msg === "auto part failed") failures.push(fields as never);
    console.log(JSON.stringify({ level, msg, ...fields }));
  },
};

const usdcBefore = await getAccount(
  connection,
  (await getOrCreateAssociatedTokenAccount(connection, funder, usdcMint, owner.publicKey)).address,
);
const outcome0 = await executePart(deps, planId, 0);
const [part0] = await db
  .select()
  .from(schema.autoPlanParts)
  .where(eq(schema.autoPlanParts.planId, planId))
  .then((rows) => rows.filter((r) => r.partIndex === 0));
if (outcome0 !== "sold" || !part0?.signature) throw new Error(`part 0: ${outcome0}`);
const usdcAfter = await getAccount(connection, usdcBefore.address);
step("partAccepted", {
  part: 0,
  lowestPrice: "0.4 tUSDC/TEST (min_out 40 tUSDC)",
  received: `${Number(usdcAfter.amount - usdcBefore.amount) / 1e6} tUSDC`,
  tx: part0.signature,
  link: explorer("tx", part0.signature),
});
save();

const outcome1 = await executePart(deps, planId, 1);
const rejected = failures.find((f) => f.signature);
if (outcome1 !== "waiting_price" || rejected?.exitGuardError !== "BelowLowestPrice") {
  throw new Error(
    `part 1 expected an on-chain BelowLowestPrice, got ${outcome1} ${JSON.stringify(rejected)}`,
  );
}
const failedTx = await connection.getTransaction(rejected.signature!, {
  commitment: "confirmed",
  maxSupportedTransactionVersion: 0,
});
step("partRejected", {
  part: 1,
  lowestPrice: "0.9 tUSDC/TEST (min_out 90 tUSDC), pool pays ~0.5",
  error: JSON.stringify(failedTx?.meta?.err),
  programError: exitGuardError(failedTx?.meta?.err),
  ownerStillHolds: `${Number((await getAccount(connection, ownerTest.address)).amount) / 1e6} TEST`,
  tx: rejected.signature,
  link: explorer("tx", rejected.signature!),
});
save();

// ---- 3. Remove permission in one tap, then cancel ------------------------------------
const revoke = (await call(app, "POST", "/me/permissions/revoke", {
  mint: testMint.toBase58(),
})) as { transaction: string };
const revokeSig = await walletSigns(revoke.transaction, owner);
const afterRevoke = await getAccount(connection, ownerTest.address);
if (afterRevoke.delegate !== null) throw new Error("delegate still set after revoke");
step("permissionRemoved", {
  tx: revokeSig,
  delegateOnChain: afterRevoke.delegate,
  delegatedAmount: afterRevoke.delegatedAmount.toString(),
  link: explorer("tx", revokeSig),
});

const cancel = (await call(app, "POST", `/me/plans/${planId}/cancel`)) as {
  transaction: string | null;
};
if (!cancel.transaction) throw new Error("cancel returned no transaction");
const cancelSig = await walletSigns(cancel.transaction, owner);
const planAfter = await connection.getAccountInfo(new PublicKey(createdPlan.plan.planAddress));
if (planAfter !== null) throw new Error("plan account still open after cancel");
step("planCancelled", {
  tx: cancelSig,
  planAccount: "closed",
  link: explorer("tx", cancelSig),
});
save();

// ---- 4. Mainnet: no program, so no plan --------------------------------------------
const mainnetEnv = env({
  EXIT_GUARD_NETWORK: "mainnet-beta",
  EXIT_GUARD_RPC_URL: args["mainnet-rpc"],
});
const mainnetApp = await buildApp({
  env: mainnetEnv,
  db: db as never,
  redis: fakeRedis() as never,
  pricesQueue: {} as never,
  autoQueue: autoQueue as never,
  coingecko: noCoinGecko,
  guardCheck: createGuardCheck(guardConfig(mainnetEnv)),
});
const refused = await mainnetApp.inject({
  method: "POST",
  url: "/me/plans",
  headers: { cookie },
  payload: {
    mint: testMint.toBase58(),
    sizeLimitRaw: "1",
    expiresAt: new Date(now + 86_400_000).toISOString(),
    parts: [{ amountRaw: "1", lowestPrice: "1", dueAt: due }],
  },
});
if (refused.statusCode !== 503) throw new Error(`mainnet plan not refused: ${refused.statusCode}`);
step("mainnetRefused", { status: refused.statusCode, body: refused.json() });
save();

await app.close();
await mainnetApp.close();
await client.close();
console.log(`\nAll checks passed. Proof written to ${outFile}`);
