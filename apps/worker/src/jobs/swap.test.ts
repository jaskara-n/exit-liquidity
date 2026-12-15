import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AccountRole, address, type Instruction } from "@solana/kit";

import { fromKitInstruction, redirectOrcaOutput } from "./swap.ts";

const WHIRLPOOL = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const EXECUTOR = "DXH9ZADMXUPHkcuh4xvVMGoNmhffmvWAxHFRU4b74jP4";
const EXECUTOR_IN = "9Nvnc6Mg1pqrVmEmraxn7yTC3YXE4fm5zngEiSVhCrhT";
const EXECUTOR_OUT = "FC4nRGFoLvXQxQ9tFhLF7PSo7BT6jJqHzLJYUJXRiFgn";
const OWNER_OUT = "HpqhXzg2hyxWDSPQj9ZDdkb3maPMVYGuT3gMm9rP9rMy";

const ix = (program: string, accounts: [string, AccountRole][], data = [1]): Instruction => ({
  programAddress: address(program),
  accounts: accounts.map(([a, role]) => ({ address: address(a), role })),
  data: new Uint8Array(data),
});

describe("Orca swap for auto mode", () => {
  it("converts kit account roles to signer and writable flags", () => {
    const out = fromKitInstruction(
      ix(WHIRLPOOL, [
        [EXECUTOR, AccountRole.WRITABLE_SIGNER],
        [EXECUTOR_IN, AccountRole.WRITABLE],
        [OWNER_OUT, AccountRole.READONLY],
      ]),
    );
    assert.deepEqual(
      out.accounts.map((a) => [a.isSigner, a.isWritable]),
      [
        [true, true],
        [false, true],
        [false, false],
      ],
    );
    assert.equal(out.data, "AQ==");
  });

  it("pays the swap output into the wallet's account and drops the executor's output account", () => {
    const swap = redirectOrcaOutput(
      [
        ix(ATA, [[EXECUTOR_IN, AccountRole.WRITABLE]]),
        ix(ATA, [[EXECUTOR_OUT, AccountRole.WRITABLE]]),
        ix(WHIRLPOOL, [
          [EXECUTOR, AccountRole.READONLY_SIGNER],
          [EXECUTOR_IN, AccountRole.WRITABLE],
          [EXECUTOR_OUT, AccountRole.WRITABLE],
        ]),
      ],
      WHIRLPOOL,
      EXECUTOR_OUT,
      OWNER_OUT,
    );
    assert.deepEqual(
      swap.swapInstruction.accounts.map((a) => a.pubkey),
      [EXECUTOR, EXECUTOR_IN, OWNER_OUT],
    );
    // Both account creations go: the input one is made by partSaleInstructions, the
    // output one is no longer used.
    assert.equal(swap.setupInstructions.length, 0);
    assert.equal(swap.cleanupInstruction, null);
  });

  it("fails loudly when Orca returns no swap", () => {
    assert.throws(() => redirectOrcaOutput([], WHIRLPOOL, EXECUTOR_OUT, OWNER_OUT), /no swap/);
  });
});
