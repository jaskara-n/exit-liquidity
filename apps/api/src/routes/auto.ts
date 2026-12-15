/**
 * Auto mode: the wallet sets a lowest price per part, an end date and a plan size,
 * and grants the exit-guard plan account permission (SPL delegate) to sell that much.
 * The worker then sells each part when it is due; the program blocks any part that
 * would pay less than its lowest price.
 *
 * The server never signs for the wallet: every transaction here is returned unsigned
 * for the wallet to approve. Cancelling stops the worker immediately (database), and
 * the returned transaction also closes the plan on-chain and removes the permission.
 */
import { autoPlanParts, autoPlans, wallets, type Db } from "@exit-liquidity/db";
import {
  cancelPlanInstruction,
  createPlanInstruction,
  decodePlan,
  MAX_PARTS,
  minOutForPrice,
  PLAN_ACCOUNT_BYTES,
  planAddress,
} from "@exit-liquidity/exit-guard";
import { partJobId } from "@exit-liquidity/jobs";
import { saleLiquidityUsd } from "@exit-liquidity/market";
import {
  createApproveCheckedInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createRevokeInstruction,
} from "@solana/spl-token";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { RouteDeps } from "../app.ts";
import type { Sessions } from "../auth/session.ts";
import { guardConfig } from "../lib/guard.ts";
import { getMarket } from "../lib/markets.ts";
import {
  accountExists,
  associatedTokenAddress,
  getAccount,
  getFeeForTransaction,
  getLatestBlockhash,
  getTokenAccounts,
  isSolanaAddress,
  rentExemptLamports,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_ACCOUNT_BYTES,
  TOKEN_PROGRAM_ID,
} from "../lib/solana.ts";
import { getAllPools } from "./exit.ts";

const USDC_DECIMALS = 6;
const U64_MAX = 2n ** 64n - 1n;
/** Longest plan the app accepts. */
const MAX_PLAN_DAYS = 90;

const Address = z.string().refine(isSolanaAddress, "Not a Solana address");
const RawAmount = z.string().regex(/^[1-9]\d{0,19}$/, "Must be a positive whole number");
const Price = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,12})?$/, "Lowest price must be a number like 0.0042")
  .refine((p) => /[1-9]/.test(p), "Lowest price must be above zero");

const CreateBody = z.object({
  mint: Address,
  sizeLimitRaw: RawAmount,
  expiresAt: z.iso.datetime({ offset: true }),
  parts: z
    .array(
      z.object({
        amountRaw: RawAmount,
        lowestPrice: Price,
        dueAt: z.iso.datetime({ offset: true }),
      }),
    )
    .min(1)
    .max(MAX_PARTS),
});
const IdParams = z.object({ id: z.uuid() });
const ActivateBody = z.object({ signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/) });
const RevokeBody = z.object({ mint: Address });

type PlanRow = typeof autoPlans.$inferSelect;
type PartRow = typeof autoPlanParts.$inferSelect;

export function planView(plan: PlanRow, parts: PartRow[]) {
  const done = parts.filter((p) => p.status === "done");
  return {
    id: plan.id,
    mint: plan.mint,
    symbol: plan.symbol,
    decimals: plan.decimals,
    status: plan.status,
    statusReason: plan.statusReason,
    planAddress: plan.planAddress,
    sizeLimitRaw: plan.sizeLimitRaw,
    expiresAt: plan.expiresAt.toISOString(),
    createdAt: plan.createdAt.toISOString(),
    liquidityBaselineUsd: Number(plan.liquidityBaselineUsd),
    soldRaw: done.reduce((s, p) => s + BigInt(p.amountRaw), 0n).toString(),
    receivedRaw: done.reduce((s, p) => s + BigInt(p.outRaw ?? "0"), 0n).toString(),
    parts: parts
      .sort((a, b) => a.partIndex - b.partIndex)
      .map((p) => ({
        index: p.partIndex,
        amountRaw: p.amountRaw,
        lowestPrice: p.lowestPrice,
        minOutRaw: p.minOutRaw,
        dueAt: p.dueAt.toISOString(),
        status: p.status,
        signature: p.signature,
        outRaw: p.outRaw,
        lastError: p.lastError,
        executedAt: p.executedAt?.toISOString() ?? null,
        attempts: p.attempts,
      })),
  };
}

export async function loadPlans(db: Db, wallet: string, ids?: string[]) {
  const plans = await db
    .select()
    .from(autoPlans)
    .where(
      ids
        ? and(eq(autoPlans.walletAddress, wallet), inArray(autoPlans.id, ids))
        : eq(autoPlans.walletAddress, wallet),
    )
    .orderBy(asc(autoPlans.createdAt));
  if (plans.length === 0) return [];
  const parts = await db
    .select()
    .from(autoPlanParts)
    .where(
      inArray(
        autoPlanParts.planId,
        plans.map((p) => p.id),
      ),
    );
  return plans.map((plan) =>
    planView(
      plan,
      parts.filter((p) => p.planId === plan.id),
    ),
  );
}

/** Statuses in which a plan may still sell (the worker checks this before every part). */
const LIVE: PlanRow["status"][] = ["awaiting_signature", "active", "paused"];

export const autoRoutes: FastifyPluginAsync<RouteDeps & { sessions: Sessions }> = async (
  app,
  deps,
) => {
  const { db, env, sessions, autoQueue } = deps;
  // Plans live on the exit-guard program's cluster, which can differ from the app's.
  const guard = guardConfig(env);
  const rpcUrl = guard.rpcUrl;
  const OUTPUT_MINT = guard.outputMint;
  const executor =
    env.EXECUTOR_PUBLIC_KEY && isSolanaAddress(env.EXECUTOR_PUBLIC_KEY)
      ? new PublicKey(env.EXECUTOR_PUBLIC_KEY)
      : null;
  const programId = guard.programId;
  /** The guard runs on another cluster than the app (e.g. devnet while the app is on mainnet). */
  const crossCluster =
    guard.network !== null &&
    env.SOLANA_NETWORK !== undefined &&
    guard.network !== env.SOLANA_NETWORK;
  const disabledReason = !programId
    ? "Auto mode is off on this server (no exit-guard program is configured)."
    : !executor
      ? "Auto mode is off on this server (no executor key is configured)."
      : !autoQueue
        ? "Auto mode is off on this server (no job queue)."
        : null;
  /** Why plans can't be created right now (e.g. no program on the guard's cluster), or null. */
  const unavailable = async () =>
    disabledReason ?? (deps.guardCheck ? await deps.guardCheck() : null);

  app.addHook("preHandler", sessions.requireWallet);

  async function unsigned(feePayer: PublicKey, instructions: TransactionInstruction[]) {
    const { blockhash, lastValidBlockHeight } = await getLatestBlockhash(rpcUrl);
    const tx = new Transaction({ feePayer, blockhash, lastValidBlockHeight }).add(...instructions);
    const transaction = tx.serialize({ requireAllSignatures: false }).toString("base64");
    return { transaction, lastValidBlockHeight };
  }

  async function removeJobs(planId: string, parts: { partIndex: number; attempts: number }[]) {
    if (!autoQueue) return;
    for (const part of parts) {
      for (let attempt = 0; attempt <= part.attempts; attempt++) {
        const job = await autoQueue.getJob(partJobId(planId, part.partIndex, attempt));
        // A job the worker is running right now is locked; it re-checks the plan status itself.
        await job?.remove().catch(() => undefined);
      }
    }
  }

  async function stopPlans(planIds: string[], status: PlanRow["status"], reason: string) {
    if (planIds.length === 0) return;
    await db
      .update(autoPlans)
      .set({ status, statusReason: reason, updatedAt: new Date() })
      .where(inArray(autoPlans.id, planIds));
    const parts = await db
      .update(autoPlanParts)
      .set({ status: "cancelled" })
      .where(
        and(
          inArray(autoPlanParts.planId, planIds),
          inArray(autoPlanParts.status, ["scheduled", "waiting_price"]),
        ),
      )
      .returning({
        planId: autoPlanParts.planId,
        partIndex: autoPlanParts.partIndex,
        attempts: autoPlanParts.attempts,
      });
    for (const id of planIds) {
      await removeJobs(
        id,
        parts.filter((p) => p.planId === id),
      );
    }
  }

  /** Checks the plan and the permission on Solana match the row; returns the problem, if any. */
  async function checkOnChain(
    row: PlanRow,
    parts: PartRow[],
    executor: PublicKey,
    programId: PublicKey,
  ) {
    const account = await getAccount(rpcUrl, row.planAddress);
    if (!account || account.owner !== programId.toBase58()) {
      return {
        error: "not_on_chain",
        message: "The plan is not on Solana yet. Wait for the transaction to confirm.",
      };
    }
    const onChain = decodePlan(account.data);
    const matches =
      onChain.owner.toBase58() === row.walletAddress &&
      onChain.mint.toBase58() === row.mint &&
      onChain.outputMint.toBase58() === row.outputMint &&
      onChain.executor.equals(executor) &&
      onChain.sizeLimit === BigInt(row.sizeLimitRaw) &&
      onChain.expiresAt === Math.floor(row.expiresAt.getTime() / 1000) &&
      onChain.parts.length === parts.length &&
      parts.every((p) => {
        const c = onChain.parts[p.partIndex];
        return c && c.amount === BigInt(p.amountRaw) && c.minOut === BigInt(p.minOutRaw);
      });
    if (!matches) {
      return {
        error: "plan_mismatch",
        message: "The plan on Solana does not match this plan. Cancel it and start again.",
      };
    }
    const input = (await getTokenAccounts(rpcUrl, row.walletAddress)).find(
      (a) => a.address === row.ownerInputAccount,
    );
    if (
      !input ||
      input.delegate !== row.planAddress ||
      // Each sale uses up part of the approval, so only the unsold rest must remain.
      BigInt(input.delegatedRawAmount ?? "0") < onChain.sizeLimit - onChain.sold
    ) {
      return {
        error: "no_permission",
        message: "The permission to sell is not on Solana. Cancel and start again.",
      };
    }
    return null;
  }

  app.get("/me/auto", async (request) => {
    const [wallet] = await db
      .select({ noticeAcceptedAt: wallets.autoNoticeAcceptedAt })
      .from(wallets)
      .where(eq(wallets.address, request.wallet));
    const reason = await unavailable();
    return {
      enabled: reason === null,
      disabledReason: reason,
      network: guard.network,
      programId: programId?.toBase58() ?? null,
      executor: executor?.toBase58() ?? null,
      audited: false as const,
      noticeAcceptedAt: wallet?.noticeAcceptedAt?.toISOString() ?? null,
      outputMint: OUTPUT_MINT,
      outputSymbol: "USDC" as const,
      outputDecimals: USDC_DECIMALS,
      plans: await loadPlans(db, request.wallet),
    };
  });

  /** The wallet read the "this program has not been audited" notice and accepted it. */
  app.post("/me/auto/notice", async (request) => {
    const [row] = await db
      .update(wallets)
      .set({ autoNoticeAcceptedAt: new Date() })
      .where(eq(wallets.address, request.wallet))
      .returning({ noticeAcceptedAt: wallets.autoNoticeAcceptedAt });
    return { noticeAcceptedAt: row?.noticeAcceptedAt?.toISOString() ?? null };
  });

  /** Step 1 of starting a plan: validate it and return the unsigned transaction. */
  app.post("/me/plans", async (request, reply) => {
    const reason = await unavailable();
    if (reason || !executor || !programId) {
      return reply.code(503).send({ error: "auto_disabled", message: reason });
    }
    const body = CreateBody.parse(request.body);
    const owner = new PublicKey(request.wallet);
    const mint = new PublicKey(body.mint);
    const bad = (message: string) => reply.code(400).send({ error: "bad_request", message });

    const [wallet] = await db
      .select({ noticeAcceptedAt: wallets.autoNoticeAcceptedAt })
      .from(wallets)
      .where(eq(wallets.address, request.wallet));
    if (!wallet?.noticeAcceptedAt) {
      return reply.code(403).send({
        error: "notice_required",
        message: "Read and accept the notice that this program has not been audited first.",
      });
    }
    if (body.mint === OUTPUT_MINT) return bad("Auto mode sells into USDC; pick another token.");

    const now = Date.now();
    const expiresAt = new Date(body.expiresAt);
    if (expiresAt.getTime() <= now + 60_000) return bad("The end date must be in the future.");
    if (expiresAt.getTime() > now + MAX_PLAN_DAYS * 86_400_000) {
      return bad(`Plans can run for at most ${MAX_PLAN_DAYS} days.`);
    }
    const sizeLimit = BigInt(body.sizeLimitRaw);
    if (sizeLimit > U64_MAX) return bad("Plan size is too large.");
    let total = 0n;
    for (const part of body.parts) {
      const due = new Date(part.dueAt).getTime();
      if (due < now - 5 * 60_000) return bad("A part is due in the past.");
      if (due >= expiresAt.getTime()) return bad("Every part must be due before the end date.");
      total += BigInt(part.amountRaw);
    }
    if (total > sizeLimit) return bad("The parts add up to more than the plan size.");

    const mintAccount = await getAccount(rpcUrl, body.mint);
    if (
      !mintAccount ||
      (mintAccount.owner !== TOKEN_PROGRAM_ID && mintAccount.owner !== TOKEN_2022_PROGRAM_ID)
    ) {
      return bad("That address is not a token.");
    }
    const tokenProgram = new PublicKey(mintAccount.owner);

    // The plan sells from one token account: the wallet's largest unfrozen one for this mint.
    const accounts = (await getTokenAccounts(rpcUrl, request.wallet))
      .filter((a) => a.mint === body.mint && !a.isFrozen)
      .sort((a, b) => (BigInt(b.rawAmount) > BigInt(a.rawAmount) ? 1 : -1));
    const input = accounts[0];
    if (!input || BigInt(input.rawAmount) < sizeLimit) {
      return bad("The plan size is more than this wallet holds in one token account.");
    }
    const decimals = input.decimals;

    // CoinGecko describes tokens on the app's cluster only. A plan on another cluster (the
    // guard on devnet) has no CoinGecko baseline, so it has no 30% liquidity pause.
    let symbol = `${body.mint.slice(0, 4)}…`;
    let liquidity = 0;
    if (!crossCluster) {
      const market = await getMarket(deps, body.mint);
      if (!market || market.priceUsd === null) {
        return reply.code(404).send({
          error: "not_tracked",
          message: "Auto mode needs CoinGecko pool data, and CoinGecko does not track this token.",
        });
      }
      const pools = await getAllPools(deps, body.mint);
      liquidity = saleLiquidityUsd(body.mint, pools.length > 0 ? pools : market.pools);
      if (liquidity <= 0) return bad("CoinGecko shows no pool liquidity for this token.");
      symbol = market.symbol;
    }

    const parts = body.parts.map((p) => {
      const amount = BigInt(p.amountRaw);
      const minOut = minOutForPrice({
        amountRaw: amount,
        inputDecimals: decimals,
        lowestPrice: p.lowestPrice,
        outputDecimals: USDC_DECIMALS,
      });
      return { ...p, amount, minOut };
    });
    if (parts.some((p) => p.minOut <= 0n || p.minOut > U64_MAX)) {
      return bad("A lowest price is too small or too large for that part.");
    }

    const plan = planAddress(programId, owner, mint);
    const existing = await db
      .select({ id: autoPlans.id })
      .from(autoPlans)
      .where(
        and(
          eq(autoPlans.walletAddress, request.wallet),
          eq(autoPlans.mint, body.mint),
          inArray(autoPlans.status, ["active", "paused"]),
        ),
      );
    if (existing.length > 0 || (await accountExists(rpcUrl, plan.toBase58()))) {
      return reply.code(409).send({
        error: "plan_exists",
        message:
          "This wallet already has a plan for this token. Cancel or close it on the plans page first.",
      });
    }

    const ownerOutput = associatedTokenAddress(request.wallet, OUTPUT_MINT);
    const [needsOutput, accountRent, planRent] = await Promise.all([
      accountExists(rpcUrl, ownerOutput).then((exists) => !exists),
      rentExemptLamports(rpcUrl, TOKEN_ACCOUNT_BYTES),
      rentExemptLamports(rpcUrl, PLAN_ACCOUNT_BYTES),
    ]);

    const { transaction, lastValidBlockHeight } = await unsigned(owner, [
      createAssociatedTokenAccountIdempotentInstruction(
        owner,
        new PublicKey(ownerOutput),
        owner,
        new PublicKey(OUTPUT_MINT),
      ),
      createPlanInstruction({
        programId,
        owner,
        mint,
        outputMint: new PublicKey(OUTPUT_MINT),
        executor,
        sizeLimit,
        expiresAt: Math.floor(expiresAt.getTime() / 1000),
        parts: parts.map((p) => ({ amount: p.amount, minOut: p.minOut })),
      }),
      // The permission: the plan account may move up to the plan size from this account.
      createApproveCheckedInstruction(
        new PublicKey(input.address),
        mint,
        plan,
        owner,
        sizeLimit,
        decimals,
        [],
        tokenProgram,
      ),
    ]);
    const networkFeeLamports = await getFeeForTransaction(rpcUrl, transaction);

    // An unsigned earlier attempt for the same token is replaced, in one transaction.
    const { row, partRows } = await db.transaction(async (db) => {
      await db
        .delete(autoPlans)
        .where(
          and(
            eq(autoPlans.walletAddress, request.wallet),
            eq(autoPlans.mint, body.mint),
            eq(autoPlans.status, "awaiting_signature"),
          ),
        );
      const [row] = await db
        .insert(autoPlans)
        .values({
          walletAddress: request.wallet,
          mint: body.mint,
          symbol,
          decimals,
          outputMint: OUTPUT_MINT,
          planAddress: plan.toBase58(),
          ownerInputAccount: input.address,
          ownerOutputAccount: ownerOutput,
          sizeLimitRaw: sizeLimit.toString(),
          expiresAt,
          status: "awaiting_signature",
          liquidityBaselineUsd: liquidity.toFixed(2),
        })
        .returning();
      const partRows = await db
        .insert(autoPlanParts)
        .values(
          parts.map((p, i) => ({
            planId: row!.id,
            partIndex: i,
            amountRaw: p.amount.toString(),
            minOutRaw: p.minOut.toString(),
            lowestPrice: p.lowestPrice,
            dueAt: new Date(p.dueAt),
          })),
        )
        .returning();
      return { row, partRows };
    });

    return reply.code(201).send({
      plan: planView(row!, partRows),
      transaction,
      lastValidBlockHeight,
      costs: {
        networkFeeLamports,
        planRentLamports: planRent,
        accountRentLamports: needsOutput ? accountRent : 0,
      },
    });
  });

  /**
   * Step 2: after the wallet signed and sent the transaction, check the plan on-chain
   * matches what was agreed and schedule its parts.
   */
  app.post("/me/plans/:id/activate", async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const { signature } = ActivateBody.parse(request.body);
    const [row] = await db
      .select()
      .from(autoPlans)
      .where(and(eq(autoPlans.id, id), eq(autoPlans.walletAddress, request.wallet)));
    if (!row) return reply.code(404).send({ error: "not_found", message: "No such plan." });
    if (row.status !== "awaiting_signature") {
      return { plan: (await loadPlans(db, request.wallet, [id]))[0] };
    }
    if (!autoQueue || !executor || !programId) {
      return reply.code(503).send({ error: "auto_disabled", message: disabledReason });
    }
    const parts = await db.select().from(autoPlanParts).where(eq(autoPlanParts.planId, id));

    const problem = await checkOnChain(row, parts, executor, programId);
    if (problem) return reply.code(409).send(problem);

    const now = Date.now();
    // Only an unsigned plan becomes active: a cancel that raced this request wins.
    const activated = await db
      .update(autoPlans)
      .set({ status: "active", createSignature: signature, updatedAt: new Date() })
      .where(and(eq(autoPlans.id, id), eq(autoPlans.status, "awaiting_signature")))
      .returning({ id: autoPlans.id });
    if (activated.length === 0) return { plan: (await loadPlans(db, request.wallet, [id]))[0] };
    for (const part of parts) {
      await autoQueue.add(
        "execute-part",
        { planId: id, partIndex: part.partIndex },
        {
          jobId: partJobId(id, part.partIndex, part.attempts),
          delay: Math.max(0, part.dueAt.getTime() - now),
        },
      );
    }
    return { plan: (await loadPlans(db, request.wallet, [id]))[0] };
  });

  /**
   * Cancel: the worker stops selling at once. The returned transaction (for the wallet
   * to sign) closes the plan account, refunding its rent, and removes the permission.
   */
  app.post("/me/plans/:id/cancel", async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const [row] = await db
      .select()
      .from(autoPlans)
      .where(and(eq(autoPlans.id, id), eq(autoPlans.walletAddress, request.wallet)));
    if (!row) return reply.code(404).send({ error: "not_found", message: "No such plan." });
    if (LIVE.includes(row.status)) await stopPlans([id], "cancelled", "Cancelled by you.");

    const owner = new PublicKey(request.wallet);
    const mint = new PublicKey(row.mint);
    const instructions: TransactionInstruction[] = [];
    const planAccount = await getAccount(rpcUrl, row.planAddress);
    if (programId && planAccount && planAccount.owner === programId.toBase58()) {
      instructions.push(cancelPlanInstruction({ programId, owner, mint }));
    }
    instructions.push(...(await revokeInstructions(owner, row.mint, row.planAddress)));

    const tx = instructions.length > 0 ? await unsigned(owner, instructions) : null;
    return {
      plan: (await loadPlans(db, request.wallet, [id]))[0],
      transaction: tx?.transaction ?? null,
      lastValidBlockHeight: tx?.lastValidBlockHeight ?? null,
    };
  });

  /**
   * Resume a paused plan. The liquidity it is measured against restarts from now
   * (the wallet chose to go on at today's liquidity), and its unsold parts are
   * scheduled again: overdue parts run now, later parts at their time.
   */
  app.post("/me/plans/:id/resume", async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const [row] = await db
      .select()
      .from(autoPlans)
      .where(and(eq(autoPlans.id, id), eq(autoPlans.walletAddress, request.wallet)));
    if (!row) return reply.code(404).send({ error: "not_found", message: "No such plan." });
    if (row.status !== "paused") {
      return reply
        .code(409)
        .send({ error: "not_paused", message: "Only a paused plan can be resumed." });
    }
    if (!autoQueue || !executor || !programId) {
      return reply.code(503).send({ error: "auto_disabled", message: disabledReason });
    }
    if (row.expiresAt.getTime() <= Date.now()) {
      await stopPlans([id], "expired", "The plan reached its end date.");
      return reply.code(409).send({ error: "expired", message: "This plan has ended." });
    }
    const parts = await db.select().from(autoPlanParts).where(eq(autoPlanParts.planId, id));
    const problem = await checkOnChain(row, parts, executor, programId);
    if (problem) return reply.code(409).send(problem);

    let liquidity = 0;
    if (!crossCluster) {
      const market = await getMarket(deps, row.mint);
      const pools = await getAllPools(deps, row.mint);
      liquidity = saleLiquidityUsd(row.mint, pools.length > 0 ? pools : (market?.pools ?? []));
      if (liquidity <= 0) {
        return reply
          .code(409)
          .send({ error: "no_liquidity", message: "CoinGecko shows no pool liquidity now." });
      }
    }
    const resumed = await db
      .update(autoPlans)
      .set({
        status: "active",
        statusReason: null,
        liquidityBaselineUsd: liquidity.toFixed(2),
        updatedAt: new Date(),
      })
      .where(and(eq(autoPlans.id, id), eq(autoPlans.status, "paused")))
      .returning({ id: autoPlans.id });
    if (resumed.length === 0) return { plan: (await loadPlans(db, request.wallet, [id]))[0] };

    const now = Date.now();
    for (const part of parts) {
      if (part.status !== "scheduled" && part.status !== "waiting_price") continue;
      // A new job id: the paused run's job already finished (skipped).
      const attempts = part.attempts + 1;
      await db
        .update(autoPlanParts)
        .set({ status: "scheduled", attempts })
        .where(and(eq(autoPlanParts.planId, id), eq(autoPlanParts.partIndex, part.partIndex)));
      await autoQueue.add(
        "execute-part",
        { planId: id, partIndex: part.partIndex },
        {
          jobId: partJobId(id, part.partIndex, attempts),
          delay: Math.max(0, part.dueAt.getTime() - now),
        },
      );
    }
    return { plan: (await loadPlans(db, request.wallet, [id]))[0] };
  });

  /** Removes the permission in one tap: revokes every plan delegate on this token's accounts. */
  app.post("/me/permissions/revoke", async (request, reply) => {
    const { mint } = RevokeBody.parse(request.body);
    if (!programId) {
      return reply.code(503).send({ error: "auto_disabled", message: disabledReason });
    }
    const owner = new PublicKey(request.wallet);
    const plan = planAddress(programId, owner, new PublicKey(mint)).toBase58();
    const instructions = await revokeInstructions(owner, mint, plan);
    if (instructions.length === 0) {
      return reply.code(404).send({
        error: "nothing_to_revoke",
        message: "No auto plan has permission to sell this token.",
      });
    }
    const live = await db
      .select({ id: autoPlans.id })
      .from(autoPlans)
      .where(
        and(
          eq(autoPlans.walletAddress, request.wallet),
          eq(autoPlans.mint, mint),
          inArray(autoPlans.status, LIVE),
        ),
      );
    const ids = live.map((p) => p.id);
    await stopPlans(ids, "permission_removed", "You removed the permission to sell.");
    return { ...(await unsigned(owner, instructions)), cancelledPlanIds: ids };
  });

  async function revokeInstructions(owner: PublicKey, mint: string, plan: string) {
    const accounts = await getTokenAccounts(rpcUrl, owner.toBase58());
    return accounts
      .filter((a) => a.mint === mint && a.delegate === plan)
      .map((a) =>
        createRevokeInstruction(new PublicKey(a.address), owner, [], new PublicKey(a.programId)),
      );
  }
};
