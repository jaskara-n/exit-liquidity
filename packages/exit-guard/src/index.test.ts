import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";

import { Keypair, PublicKey } from "@solana/web3.js";

import {
  createPlanInstruction,
  decodePlan,
  DEFAULT_PROGRAM_ID,
  errorCode,
  executePartInstruction,
  exitGuardError,
  minOutForPrice,
  PLAN_DISCRIMINATOR,
  planAddress,
} from "./index.ts";

const programId = new PublicKey(DEFAULT_PROGRAM_ID);

describe("exit-guard client", () => {
  it("uses Anchor discriminators", () => {
    const expected = createHash("sha256").update("account:Plan").digest().subarray(0, 8);
    assert.deepEqual(PLAN_DISCRIMINATOR, expected);
  });

  it("encodes create_plan args in declaration order", () => {
    const owner = Keypair.generate().publicKey;
    const mint = Keypair.generate().publicKey;
    const ix = createPlanInstruction({
      programId,
      owner,
      mint,
      outputMint: Keypair.generate().publicKey,
      executor: Keypair.generate().publicKey,
      sizeLimit: 1_000n,
      expiresAt: 1_900_000_000,
      parts: [
        { amount: 400n, minOut: 7n },
        { amount: 600n, minOut: 9n },
      ],
    });
    const d = ix.data;
    assert.deepEqual(
      d.subarray(0, 8),
      createHash("sha256").update("global:create_plan").digest().subarray(0, 8),
    );
    assert.equal(d.readBigUInt64LE(8), 1_000n);
    assert.equal(d.readBigInt64LE(16), 1_900_000_000n);
    assert.equal(d.readUInt32LE(24), 2);
    assert.equal(d.readBigUInt64LE(28), 400n);
    assert.equal(d.readBigUInt64LE(36), 7n);
    assert.equal(d.length, 8 + 8 + 8 + 4 + 2 * 16);
    assert.ok(ix.keys[4]!.pubkey.equals(planAddress(programId, owner, mint)));
    assert.ok(ix.keys[0]!.isSigner);
  });

  it("orders execute_part accounts as the program expects", () => {
    const k = () => Keypair.generate().publicKey;
    const ix = executePartInstruction({
      programId,
      executor: k(),
      plan: k(),
      ownerInput: k(),
      executorInput: k(),
      ownerOutput: k(),
      mint: k(),
      tokenProgram: k(),
      partIndex: 3,
    });
    assert.equal(ix.keys.length, 8);
    assert.equal(ix.data[8], 3);
    assert.equal(ix.keys[7]!.pubkey.toBase58(), "Sysvar1nstructions1111111111111111111111111");
  });

  it("decodes a Plan account", () => {
    const keys = Array.from({ length: 5 }, () => Keypair.generate().publicKey);
    const u64 = (v: bigint) => {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(v);
      return b;
    };
    const data = Buffer.concat([
      PLAN_DISCRIMINATOR,
      keys[0]!.toBuffer(),
      keys[1]!.toBuffer(),
      keys[2]!.toBuffer(),
      keys[3]!.toBuffer(),
      u64(1_000n),
      u64(400n),
      u64(1_900_000_000n),
      Buffer.from([254, 0, 0]),
      keys[4]!.toBuffer(),
      u64(0n),
      Buffer.from([2, 0, 0, 0]),
      u64(400n),
      u64(7n),
      Buffer.from([1]),
      u64(600n),
      u64(9n),
      Buffer.from([0]),
    ]);
    const plan = decodePlan(data);
    assert.ok(plan.owner.equals(keys[0]!));
    assert.equal(plan.sold, 400n);
    assert.equal(plan.expiresAt, 1_900_000_000);
    assert.equal(plan.bump, 254);
    assert.deepEqual(plan.parts, [
      { amount: 400n, minOut: 7n, executed: true },
      { amount: 600n, minOut: 9n, executed: false },
    ]);
  });

  it("maps custom errors and computes floors that round up", () => {
    assert.equal(errorCode("BelowLowestPrice"), 6011);
    assert.equal(exitGuardError({ InstructionError: [2, { Custom: 6011 }] }), "BelowLowestPrice");
    assert.equal(exitGuardError("nope"), null);
    // 1,000 tokens (6 decimals) at 0.0123 USDC = 12.3 USDC = 12,300,000 raw.
    assert.equal(
      minOutForPrice({
        amountRaw: 1_000_000_000n,
        inputDecimals: 6,
        lowestPrice: "0.0123",
        outputDecimals: 6,
      }),
      12_300_000n,
    );
    // 1 raw unit at 0.0000001: rounds up to 1 raw USDC, never 0.
    assert.equal(
      minOutForPrice({
        amountRaw: 1n,
        inputDecimals: 0,
        lowestPrice: "0.0000001",
        outputDecimals: 6,
      }),
      1n,
    );
  });
});
