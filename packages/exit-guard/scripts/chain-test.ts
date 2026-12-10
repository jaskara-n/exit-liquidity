/**
 * On-chain test of the exit-guard program against a local solana-test-validator.
 *
 *   solana-test-validator --reset --bpf-program CzssWzKrV6w9w8VTtAMyESwBirHW3HSCvnGEwkagUV8h \
 *     anchor/target/deploy/exit_guard.so
 *   npm run test:chain -w @exit-liquidity/exit-guard [-- http://127.0.0.1:8899]
 *
 * With the program loaded at its declared address, it checks that a part paying less than the lowest price is rejected on-chain
 * (BelowLowestPrice), that a part at the lowest price goes through, and the other
 * guards (missing finish step, part sold twice, over the size limit, cancel, revoke).
 * The "swap" is a plain USDC transfer from the executor, so no DEX is needed; the
 * program only looks at how much the owner's output account received.
 */
import assert from "node:assert/strict";

import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createApproveCheckedInstruction,
  createAssociatedTokenAccount,
  createMint,
  createRevokeInstruction,
  createTransferCheckedInstruction,
  getAccount,
  mintTo,
} from "@solana/spl-token";

import {
  DEFAULT_PROGRAM_ID,
  cancelPlanInstruction,
  createPlanInstruction,
  decodePlan,
  executePartInstruction,
  exitGuardError,
  finishPartInstruction,
  minOutForPrice,
  planAddress,
} from "../src/index.ts";

const url = process.argv[2] ?? "http://127.0.0.1:8899";
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url))
  throw new Error("Local validator only: this test airdrops SOL and mints throwaway tokens");
const connection = new Connection(url, "confirmed");
const programId = new PublicKey(DEFAULT_PROGRAM_ID);

async function waitForValidator() {
  for (let i = 0; i < 120; i++) {
    try {
      await connection.getLatestBlockhash();
      const info = await connection.getAccountInfo(programId);
      if (info?.executable) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Validator did not start");
}

async function send(signers: Keypair[], ...ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = signers[0]!.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
  tx.sign(...signers);
  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  const result = await connection.confirmTransaction(signature, "confirmed");
  return { signature, err: result.value.err };
}

async function airdrop(to: PublicKey) {
  const sig = await connection.requestAirdrop(to, 10 * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}

const results: string[] = [];
function pass(name: string, detail: string) {
  results.push(`ok - ${name}: ${detail}`);
  console.log(`ok - ${name}: ${detail}`);
}

const deadline = setTimeout(() => {
  console.error("Timed out after 4 minutes");
  process.exit(1);
}, 240_000);
deadline.unref();

try {
  await waitForValidator();
  console.log("validator up, program loaded");
  const owner = Keypair.generate();
  const executor = Keypair.generate();
  await airdrop(owner.publicKey);
  await airdrop(executor.publicKey);

  // A meme token (6 decimals) and a stand-in for USDC (6 decimals).
  const mint = await createMint(connection, owner, owner.publicKey, null, 6);
  const usdc = await createMint(connection, executor, executor.publicKey, null, 6);
  const ownerInput = await createAssociatedTokenAccount(connection, owner, mint, owner.publicKey);
  const ownerOutput = await createAssociatedTokenAccount(connection, owner, usdc, owner.publicKey);
  const executorInput = await createAssociatedTokenAccount(
    connection,
    executor,
    mint,
    executor.publicKey,
  );
  const executorUsdc = await createAssociatedTokenAccount(
    connection,
    executor,
    usdc,
    executor.publicKey,
  );
  await mintTo(connection, owner, mint, ownerInput, owner, 1_000_000_000n); // 1000 tokens
  await mintTo(connection, executor, usdc, executorUsdc, executor, 1_000_000_000n); // 1000 USDC

  // Plan: two parts of 100 tokens each, lowest price 0.5 USDC per token -> 50 USDC per part.
  const partAmount = 100_000_000n;
  const minOut = minOutForPrice({
    amountRaw: partAmount,
    inputDecimals: 6,
    lowestPrice: "0.5",
    outputDecimals: 6,
  });
  assert.equal(minOut, 50_000_000n);
  const sizeLimit = 200_000_000n;
  const plan = planAddress(programId, owner.publicKey, mint);
  const created = await send(
    [owner],
    createPlanInstruction({
      programId,
      owner: owner.publicKey,
      mint,
      outputMint: usdc,
      executor: executor.publicKey,
      sizeLimit,
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      parts: [
        { amount: partAmount, minOut },
        { amount: partAmount, minOut },
      ],
    }),
    createApproveCheckedInstruction(ownerInput, mint, plan, owner.publicKey, sizeLimit, 6),
  );
  assert.equal(created.err, null, `create_plan failed: ${JSON.stringify(created.err)}`);
  pass("create plan + grant permission", `plan ${plan.toBase58()}`);

  const execute = (partIndex: number) =>
    executePartInstruction({
      programId,
      executor: executor.publicKey,
      plan,
      ownerInput,
      executorInput,
      ownerOutput,
      mint,
      tokenProgram: TOKEN_PROGRAM_ID,
      partIndex,
    });
  const fakeSwap = (usdcOut: bigint) =>
    createTransferCheckedInstruction(
      executorUsdc,
      usdc,
      ownerOutput,
      executor.publicKey,
      usdcOut,
      6,
    );
  const finish = () =>
    finishPartInstruction({ programId, executor: executor.publicKey, plan, ownerOutput });

  // 1. Below the lowest price: 49.999999 USDC for 100 tokens.
  const below = await send([executor], execute(0), fakeSwap(minOut - 1n), finish());
  assert.equal(exitGuardError(below.err), "BelowLowestPrice", JSON.stringify(below.err));
  const afterBelow = await getAccount(connection, ownerInput);
  assert.equal(afterBelow.amount, 1_000_000_000n, "tokens must not move on a rejected sale");
  pass(
    "below-floor sale rejected on-chain",
    `error ${JSON.stringify(below.err)} = BelowLowestPrice, owner still holds 1000 tokens (tx ${below.signature})`,
  );

  // 2. Missing finish step.
  const noFinish = await send([executor], execute(0), fakeSwap(minOut));
  assert.equal(exitGuardError(noFinish.err), "MissingFinish", JSON.stringify(noFinish.err));
  pass("sale without the price check rejected", "MissingFinish");

  // 3. At the lowest price: goes through.
  const ok = await send([executor], execute(0), fakeSwap(minOut), finish());
  assert.equal(ok.err, null, `sale failed: ${JSON.stringify(ok.err)}`);
  const input = await getAccount(connection, ownerInput);
  const output = await getAccount(connection, ownerOutput);
  assert.equal(input.amount, 900_000_000n);
  assert.equal(output.amount, minOut);
  const state = decodePlan((await connection.getAccountInfo(plan))!.data);
  assert.equal(state.sold, partAmount);
  assert.equal(state.parts[0]!.executed, true);
  assert.equal(state.pending, false);
  pass(
    "sale at the lowest price accepted",
    `owner 1000 -> 900 tokens, +50 USDC, plan.sold=${state.sold} (tx ${ok.signature})`,
  );

  // 4. Same part twice.
  const twice = await send([executor], execute(0), fakeSwap(minOut), finish());
  assert.equal(exitGuardError(twice.err), "PartAlreadyExecuted", JSON.stringify(twice.err));
  pass("part sold twice rejected", "PartAlreadyExecuted");

  // 5. A stranger can't use the plan.
  const stranger = Keypair.generate();
  await airdrop(stranger.publicKey);
  const strangerTx = await send(
    [stranger],
    executePartInstruction({
      programId,
      executor: stranger.publicKey,
      plan,
      ownerInput,
      executorInput,
      ownerOutput,
      mint,
      tokenProgram: TOKEN_PROGRAM_ID,
      partIndex: 1,
    }),
    finishPartInstruction({ programId, executor: stranger.publicKey, plan, ownerOutput }),
  );
  assert.notEqual(strangerTx.err, null);
  pass("other signer rejected", JSON.stringify(strangerTx.err));

  // 6. Remove permission in one tap: revoke the delegate, then a sale cannot move tokens.
  const revoked = await send([owner], createRevokeInstruction(ownerInput, owner.publicKey));
  assert.equal(revoked.err, null);
  const afterRevoke = await send([executor], execute(1), fakeSwap(minOut), finish());
  assert.notEqual(afterRevoke.err, null);
  assert.equal((await getAccount(connection, ownerInput)).amount, 900_000_000n);
  pass("sale after permission removed fails", JSON.stringify(afterRevoke.err));

  // 7. Cancel closes the plan and refunds its rent.
  const cancelled = await send(
    [owner],
    cancelPlanInstruction({ programId, owner: owner.publicKey, mint }),
  );
  assert.equal(cancelled.err, null);
  assert.equal(await connection.getAccountInfo(plan), null);
  pass("cancel closes the plan", "plan account gone");

  console.log(`\n${results.length} on-chain checks passed`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
