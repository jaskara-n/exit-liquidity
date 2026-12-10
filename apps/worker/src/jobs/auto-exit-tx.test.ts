import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DEFAULT_PROGRAM_ID } from "@exit-liquidity/exit-guard";
import type { SwapInstructions } from "@exit-liquidity/jupiter";
import { Keypair, PublicKey } from "@solana/web3.js";

import { partSaleInstructions, receivedRaw } from "./auto-exit-tx.ts";

const key = () => Keypair.generate().publicKey;
const jup = (programId: string, data: number) => ({
  programId,
  accounts: [{ pubkey: key().toBase58(), isSigner: false, isWritable: true }],
  data: Buffer.from([data]).toString("base64"),
});
const COMPUTE = "ComputeBudget111111111111111111111111111111";
const JUP = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";

describe("auto part transaction", () => {
  it("puts execute_part before the swap and finish_part last", () => {
    const swap: SwapInstructions = {
      computeBudgetInstructions: [jup(COMPUTE, 2), jup(COMPUTE, 3)],
      setupInstructions: [jup(JUP, 10)],
      swapInstruction: jup(JUP, 11),
      cleanupInstruction: jup(JUP, 12),
      addressLookupTableAddresses: [],
    };
    const programId = new PublicKey(DEFAULT_PROGRAM_ID);
    const built = partSaleInstructions(
      {
        programId,
        executor: key(),
        plan: key(),
        mint: key(),
        tokenProgram: new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
        ownerInput: key(),
        ownerOutput: key(),
        partIndex: 3,
      },
      swap,
    );
    const ids = built.instructions.map((ix) => ix.programId.toBase58());
    assert.deepEqual(ids.slice(0, 2), [COMPUTE, COMPUTE]);
    assert.equal(ids[2], "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
    assert.equal(built.executeIndex, 3);
    assert.equal(ids[3], DEFAULT_PROGRAM_ID);
    assert.equal(built.instructions[3]!.data.at(-1), 3, "part index");
    assert.deepEqual(
      built.instructions.slice(4, 7).map((ix) => ix.data[0]),
      [10, 11, 12],
    );
    assert.equal(built.finishIndex, 7);
    assert.equal(ids[7], DEFAULT_PROGRAM_ID);
    assert.equal(built.instructions.length, 8);
    // execute_part's executor input account is the one Jupiter swaps from.
    assert.ok(built.instructions[3]!.keys[3]!.pubkey.equals(built.executorInput));
  });

  it("reads what the owner's account received from the transaction meta", () => {
    const keys = ["a", "b", "owner-usdc"];
    const balance = (accountIndex: number, amount: string) => ({
      accountIndex,
      uiTokenAmount: { amount },
    });
    assert.equal(
      receivedRaw(keys, "owner-usdc", [balance(2, "100")], [balance(2, "450000100")]),
      450_000_000n,
    );
    // New account: no pre balance.
    assert.equal(receivedRaw(keys, "owner-usdc", [], [balance(2, "5")]), 5n);
    assert.equal(receivedRaw(keys, "missing", [], []), null);
  });
});
