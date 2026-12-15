/**
 * Auto mode in the worker: sells due parts of active plans through a swap provider
 * (Jupiter on mainnet, an Orca pool on devnet), with the exit-guard program blocking any
 * part below its lowest price, and pauses plans whose pool liquidity (CoinGecko) drops
 * more than 30% since they started. Plans created without a CoinGecko baseline (tokens on
 * a cluster CoinGecko doesn't cover, i.e. devnet) have no liquidity pause.
 */
import type { CoinGeckoClient } from "@exit-liquidity/coingecko";
import { autoPlanParts, autoPlans, notifications, type Db } from "@exit-liquidity/db";
import { decodePlan, exitGuardErrorAt } from "@exit-liquidity/exit-guard";
import { partJobId, type AutoExitQueue } from "@exit-liquidity/jobs";
import type { JupiterClient } from "@exit-liquidity/jupiter";
import { liquidityDrop, liquidityPulled, saleLiquidityUsd } from "@exit-liquidity/market";
import { unpackAccount } from "@solana/spl-token";
import {
  type AddressLookupTableAccount,
  type Connection,
  type Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { and, eq, inArray } from "drizzle-orm";

import { partSaleInstructions, receivedRaw } from "./auto-exit-tx.ts";
import { jupiterSwap, type SwapProvider } from "./swap.ts";

export interface AutoDeps {
  db: Db;
  coingecko: CoinGeckoClient;
  jupiter: JupiterClient;
  /** Where parts are swapped; Jupiter (above) when unset. */
  swap?: SwapProvider;
  /**
   * Sends a part even when the live quote is below its lowest price, so the program's
   * on-chain check is what stops it. Only for proving the guard (scripts/guard-proof.ts).
   */
  sendBelowFloor?: boolean;
  connection: Connection;
  executor: Keypair;
  programId: PublicKey;
  queue: AutoExitQueue;
  log: (level: "info" | "error", msg: string, fields?: Record<string, unknown>) => void;
}

/** Wait before checking the price again when Jupiter quotes below the lowest price. */
export const PRICE_RETRY_MS = 15 * 60_000;
/** Wait before retrying a sale that failed for another reason. */
export const ERROR_RETRY_MS = 5 * 60_000;
export const MAX_ERROR_ATTEMPTS = 5;

type PlanRow = typeof autoPlans.$inferSelect;
type PartRow = typeof autoPlanParts.$inferSelect;

const formatUsdc = (raw: bigint | string) => (Number(raw) / 1e6).toFixed(2);

async function notify(
  deps: { db: Db },
  plan: PlanRow,
  kind: string,
  title: string,
  body: string,
  data: Record<string, unknown> = {},
) {
  await deps.db.insert(notifications).values({
    walletAddress: plan.walletAddress,
    kind,
    title,
    body,
    url: `/exit/${plan.mint}`,
    data: { planId: plan.id, ...data },
  });
}

async function setPlan(deps: { db: Db }, plan: PlanRow, status: PlanRow["status"], reason: string) {
  await deps.db
    .update(autoPlans)
    .set({ status, statusReason: reason, updatedAt: new Date() })
    .where(eq(autoPlans.id, plan.id));
  if (status !== "paused") {
    await deps.db
      .update(autoPlanParts)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(autoPlanParts.planId, plan.id),
          inArray(autoPlanParts.status, ["scheduled", "waiting_price"]),
        ),
      );
  }
}

async function setPart(deps: AutoDeps, part: PartRow, values: Partial<PartRow>) {
  await deps.db
    .update(autoPlanParts)
    .set(values)
    .where(and(eq(autoPlanParts.planId, part.planId), eq(autoPlanParts.partIndex, part.partIndex)));
}

/** Schedules the part again (a new job id per attempt) unless that would be after the end date. */
async function retryLater(
  deps: AutoDeps,
  plan: PlanRow,
  part: PartRow,
  status: "scheduled" | "waiting_price",
  delayMs: number,
  lastError: string,
  isError = false,
) {
  const attempts = part.attempts + 1;
  const errors = part.errors + (isError ? 1 : 0);
  if (Date.now() + delayMs >= plan.expiresAt.getTime()) {
    await setPart(deps, part, { status: "cancelled", attempts, errors, lastError });
    await notify(
      deps,
      plan,
      "plan_part_unsold",
      `${plan.symbol}: part ${part.partIndex + 1} not sold`,
      `${lastError} The plan ends before it can try again.`,
    );
    await finishIfDone(deps, plan);
    return;
  }
  await setPart(deps, part, { status, attempts, errors, lastError });
  await deps.queue.add(
    "execute-part",
    { planId: plan.id, partIndex: part.partIndex },
    { jobId: partJobId(plan.id, part.partIndex, attempts), delay: delayMs },
  );
}

async function finishIfDone(deps: AutoDeps, plan: PlanRow) {
  const parts = await deps.db.select().from(autoPlanParts).where(eq(autoPlanParts.planId, plan.id));
  if (parts.some((p) => ["scheduled", "executing", "waiting_price"].includes(p.status))) return;
  const sold = parts.filter((p) => p.status === "done");
  const received = sold.reduce((s, p) => s + BigInt(p.outRaw ?? "0"), 0n);
  await setPlan(deps, plan, "completed", `${sold.length} of ${parts.length} parts sold.`);
  await notify(
    deps,
    plan,
    "plan_completed",
    `${plan.symbol} plan finished`,
    `${sold.length} of ${parts.length} parts sold for ${formatUsdc(received)} USDC in total.`,
  );
}

/** Pauses the plan when its pools lost more than 30% of their liquidity. Returns true if paused. */
async function pauseIfLiquidityPulled(deps: { db: Db }, plan: PlanRow, currentUsd: number) {
  const baseline = Number(plan.liquidityBaselineUsd);
  if (!liquidityPulled(baseline, currentUsd)) return false;
  const drop = Math.round(liquidityDrop(baseline, currentUsd) * 100);
  const reason = `Pool liquidity fell ${drop}% since the plan started ($${Math.round(
    baseline,
  ).toLocaleString("en-US")} → $${Math.round(currentUsd).toLocaleString("en-US")}, CoinGecko).`;
  await setPlan(deps, plan, "paused", reason);
  await notify(
    deps,
    plan,
    "plan_paused",
    `${plan.symbol} plan paused`,
    `${reason} No part is sold while paused; resume or cancel it in the app.`,
    {
      baselineUsd: baseline,
      currentUsd,
    },
  );
  return true;
}

export type PartOutcome =
  | "skipped"
  | "expired"
  | "paused"
  | "permission_removed"
  | "waiting_price"
  | "retry"
  | "failed"
  | "sold";

/**
 * Runs one part. Any error thrown on the way (CoinGecko, RPC, Jupiter) is recorded on
 * the part and it is scheduled again, so a part never ends up without a job.
 */
export async function executePart(
  deps: AutoDeps,
  planId: string,
  partIndex: number,
): Promise<PartOutcome> {
  try {
    return await runPart(deps, planId, partIndex);
  } catch (error) {
    const [plan] = await deps.db.select().from(autoPlans).where(eq(autoPlans.id, planId));
    const [part] = await deps.db
      .select()
      .from(autoPlanParts)
      .where(and(eq(autoPlanParts.planId, planId), eq(autoPlanParts.partIndex, partIndex)));
    if (!plan || !part) throw error;
    const message = error instanceof Error ? error.message : String(error);
    deps.log("error", "auto part run failed", { planId, partIndex, error: message });
    return failed(deps, plan, part, error, []);
  }
}

async function runPart(deps: AutoDeps, planId: string, partIndex: number): Promise<PartOutcome> {
  const [plan] = await deps.db.select().from(autoPlans).where(eq(autoPlans.id, planId));
  const [part] = await deps.db
    .select()
    .from(autoPlanParts)
    .where(and(eq(autoPlanParts.planId, planId), eq(autoPlanParts.partIndex, partIndex)));
  if (!plan || !part || plan.status !== "active") return "skipped";
  if (part.status === "done" || part.status === "cancelled" || part.status === "failed") {
    return "skipped";
  }

  if (Date.now() >= plan.expiresAt.getTime()) {
    await setPlan(deps, plan, "expired", "The plan reached its end date.");
    await notify(
      deps,
      plan,
      "plan_expired",
      `${plan.symbol} plan ended`,
      "It reached its end date.",
    );
    return "expired";
  }

  // 1. Liquidity (CoinGecko), when the plan has a CoinGecko baseline.
  if (Number(plan.liquidityBaselineUsd) > 0) {
    const pools = await deps.coingecko.getTokenPools(plan.mint, 1);
    if (await pauseIfLiquidityPulled(deps, plan, saleLiquidityUsd(plan.mint, pools))) {
      return "paused";
    }
  }

  // 2. On-chain state: the plan, the permission and the balance.
  const planKey = new PublicKey(plan.planAddress);
  const ownerInput = new PublicKey(plan.ownerInputAccount);
  const [planInfo, inputInfo] = await deps.connection.getMultipleAccountsInfo(
    [planKey, ownerInput],
    "confirmed",
  );
  if (!planInfo || !planInfo.owner.equals(deps.programId)) {
    await setPlan(deps, plan, "cancelled", "The plan was closed on Solana.");
    return "skipped";
  }
  const onChain = decodePlan(planInfo.data);
  if (onChain.parts[partIndex]?.executed) {
    // Sold by an earlier run whose result was not recorded.
    await setPart(deps, part, { status: "done", executedAt: part.executedAt ?? new Date() });
    await finishIfDone(deps, plan);
    return "sold";
  }
  const amount = BigInt(part.amountRaw);
  const input = inputInfo ? unpackAccount(ownerInput, inputInfo, inputInfo.owner) : null;
  if (!input || !input.delegate?.equals(planKey) || input.delegatedAmount < amount) {
    await setPlan(deps, plan, "permission_removed", "The permission to sell was removed.");
    await notify(
      deps,
      plan,
      "plan_permission_removed",
      `${plan.symbol} plan stopped`,
      "The permission to sell this token was removed, so no more parts will be sold.",
    );
    return "permission_removed";
  }
  if (input.amount < amount) {
    const reason = "The wallet no longer holds enough of this token for the next part.";
    await setPlan(deps, plan, "paused", reason);
    await notify(
      deps,
      plan,
      "plan_paused",
      `${plan.symbol} plan paused`,
      `${reason} No part is sold while paused; resume or cancel it in the app.`,
    );
    return "paused";
  }

  // 3. Price: the live quote must reach the part's lowest price.
  const swapper = deps.swap ?? jupiterSwap(deps.jupiter);
  const minOut = BigInt(part.minOutRaw);
  const trade = { inputMint: plan.mint, outputMint: plan.outputMint, amountRaw: part.amountRaw };
  const quote = await swapper.quote(trade);
  if (quote.outAmount < minOut && !deps.sendBelowFloor) {
    await retryLater(
      deps,
      plan,
      part,
      "waiting_price",
      PRICE_RETRY_MS,
      `${swapper.name} quoted ${formatUsdc(quote.outAmount)} USDC, below your lowest ${formatUsdc(minOut)} USDC.`,
    );
    return "waiting_price";
  }

  // 4. Build, sign and send the sale.
  const swap = await swapper.instructions({
    ...trade,
    quote,
    executor: deps.executor.publicKey,
    destination: plan.ownerOutputAccount,
  });
  const built = partSaleInstructions(
    {
      programId: deps.programId,
      executor: deps.executor.publicKey,
      plan: planKey,
      mint: new PublicKey(plan.mint),
      tokenProgram: inputInfo!.owner,
      ownerInput,
      ownerOutput: new PublicKey(plan.ownerOutputAccount),
      partIndex,
    },
    swap,
  );
  const tables = (
    await Promise.all(
      swap.addressLookupTableAddresses.map((a) =>
        deps.connection.getAddressLookupTable(new PublicKey(a)).then((r) => r.value),
      ),
    )
  ).filter((t): t is AddressLookupTableAccount => t !== null);
  const { blockhash, lastValidBlockHeight } = await deps.connection.getLatestBlockhash("confirmed");
  const tx = new VersionedTransaction(
    new TransactionMessage({
      payerKey: deps.executor.publicKey,
      recentBlockhash: blockhash,
      instructions: built.instructions,
    }).compileToV0Message(tables),
  );
  tx.sign([deps.executor]);
  const ours = [built.executeIndex, built.finishIndex];

  // The user may have cancelled while this run was building the sale.
  const [current] = await deps.db
    .select({ status: autoPlans.status })
    .from(autoPlans)
    .where(eq(autoPlans.id, planId));
  if (current?.status !== "active") return "skipped";
  await setPart(deps, part, { status: "executing", lastError: null });
  let signature: string;
  try {
    signature = await deps.connection.sendRawTransaction(tx.serialize(), {
      preflightCommitment: "confirmed",
      maxRetries: 3,
      // A below-floor proof run must land on-chain to show the program rejecting it.
      skipPreflight: deps.sendBelowFloor === true,
    });
  } catch (error) {
    return failed(deps, plan, part, error, ours);
  }

  const result = await confirm(deps.connection, signature, lastValidBlockHeight);
  if (result.status === "expired") {
    await retryLater(deps, plan, part, "scheduled", 60_000, "The sale did not land in time.");
    return "retry";
  }
  if (result.err) return failed(deps, plan, part, result.err, ours, signature);

  const out = await outputReceived(deps.connection, signature, plan.ownerOutputAccount);
  await setPart(deps, part, {
    status: "done",
    signature,
    outRaw: out?.toString() ?? null,
    executedAt: new Date(),
    lastError: null,
  });
  await notify(
    deps,
    plan,
    "plan_part_sold",
    `${plan.symbol}: part ${partIndex + 1} sold`,
    out === null
      ? "The part was sold."
      : `Received ${formatUsdc(out)} USDC (your lowest was ${formatUsdc(minOut)}).`,
    { signature },
  );
  deps.log("info", "auto part sold", { planId, partIndex, signature });
  await finishIfDone(deps, plan);
  return "sold";
}

async function failed(
  deps: AutoDeps,
  plan: PlanRow,
  part: PartRow,
  error: unknown,
  ours: number[],
  signature?: string,
): Promise<PartOutcome> {
  const name = exitGuardErrorAt(error, ours);
  deps.log("error", "auto part failed", {
    planId: plan.id,
    partIndex: part.partIndex,
    signature,
    exitGuardError: name,
    error: error instanceof Error ? error.message : JSON.stringify(error),
  });
  if (name === "BelowLowestPrice") {
    await retryLater(
      deps,
      plan,
      part,
      "waiting_price",
      PRICE_RETRY_MS,
      "The price moved below your lowest price; the program blocked the sale.",
    );
    return "waiting_price";
  }
  if (name === "PartAlreadyExecuted") {
    // An earlier run sold it; keep what that run recorded.
    if (part.status !== "done") {
      await setPart(deps, part, { status: "done", executedAt: part.executedAt ?? new Date() });
    }
    await finishIfDone(deps, plan);
    return "sold";
  }
  if (name === "PlanExpired") {
    await setPlan(deps, plan, "expired", "The plan reached its end date.");
    return "expired";
  }
  const detail = error instanceof Error ? error.message : JSON.stringify(error);
  const message = name
    ? `Blocked by the program: ${name}.`
    : `The sale could not go through: ${detail.slice(0, 200)}`;
  if (part.errors + 1 >= MAX_ERROR_ATTEMPTS) {
    await setPart(deps, part, {
      status: "failed",
      attempts: part.attempts + 1,
      errors: part.errors + 1,
      lastError: message,
    });
    await notify(
      deps,
      plan,
      "plan_part_failed",
      `${plan.symbol}: part ${part.partIndex + 1} failed`,
      message,
    );
    await finishIfDone(deps, plan);
    return "failed";
  }
  await retryLater(deps, plan, part, "scheduled", ERROR_RETRY_MS, message, true);
  return "retry";
}

async function confirm(
  connection: Connection,
  signature: string,
  lastValidBlockHeight: number,
): Promise<{ status: "confirmed"; err: unknown } | { status: "expired" }> {
  for (;;) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const status = value[0];
    if (
      status &&
      (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")
    ) {
      return { status: "confirmed", err: status.err };
    }
    if (status?.err) return { status: "confirmed", err: status.err };
    if ((await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) {
      // One last look: it may have landed right at the end.
      const last = (
        await connection.getSignatureStatuses([signature], { searchTransactionHistory: true })
      ).value[0];
      return last ? { status: "confirmed", err: last.err } : { status: "expired" };
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }
}

async function outputReceived(connection: Connection, signature: string, account: string) {
  const tx = await connection.getTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (!tx?.meta) return null;
  const keys = [
    ...tx.transaction.message.staticAccountKeys.map((k) => k.toBase58()),
    ...(tx.meta.loadedAddresses?.writable ?? []).map((k) => k.toBase58()),
    ...(tx.meta.loadedAddresses?.readonly ?? []).map((k) => k.toBase58()),
  ];
  return receivedRaw(keys, account, tx.meta.preTokenBalances, tx.meta.postTokenBalances);
}

/**
 * Repeating check of every active plan: end dates, and pool liquidity (one CoinGecko
 * call per token) so a plan pauses even between parts.
 */
export async function watchPlans(deps: Pick<AutoDeps, "db" | "coingecko" | "log">) {
  const active = await deps.db.select().from(autoPlans).where(eq(autoPlans.status, "active"));
  const byMint = new Map<string, PlanRow[]>();
  for (const plan of active) byMint.set(plan.mint, [...(byMint.get(plan.mint) ?? []), plan]);
  let paused = 0;
  for (const [mint, plans] of byMint) {
    let liquidity: number | null = null;
    // Plans without a CoinGecko baseline (devnet tokens) only have their end dates checked.
    if (plans.some((p) => Number(p.liquidityBaselineUsd) > 0)) {
      try {
        liquidity = saleLiquidityUsd(mint, await deps.coingecko.getTokenPools(mint, 1));
      } catch (error) {
        deps.log("error", "watch-plans: CoinGecko pools failed", {
          mint,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    for (const plan of plans) {
      if (Date.now() >= plan.expiresAt.getTime()) {
        await setPlan(deps, plan, "expired", "The plan reached its end date.");
        await notify(
          deps,
          plan,
          "plan_expired",
          `${plan.symbol} plan ended`,
          "It reached its end date.",
        );
        continue;
      }
      if (liquidity !== null && (await pauseIfLiquidityPulled(deps, plan, liquidity))) paused++;
    }
  }
  return { checked: active.length, paused };
}
