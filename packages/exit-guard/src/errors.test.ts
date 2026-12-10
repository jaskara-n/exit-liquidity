import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { exitGuardErrorAt, instructionError, PLAN_ACCOUNT_BYTES } from "./index.ts";

describe("instruction errors", () => {
  it("reads a status error and a simulation message", () => {
    assert.deepEqual(instructionError({ InstructionError: [6, { Custom: 6011 }] }), {
      index: 6,
      code: 6011,
    });
    assert.deepEqual(
      instructionError(
        new Error(
          "Transaction simulation failed: Error processing Instruction 6: custom program error: 0x177b",
        ),
      ),
      { index: 6, code: 6011 },
    );
    assert.equal(instructionError("blockhash not found"), null);
  });

  it("names exit-guard errors only for exit-guard instructions", () => {
    // Jupiter's slippage error (6001) at the swap instruction is not AlreadyExpired.
    assert.equal(exitGuardErrorAt({ InstructionError: [4, { Custom: 6001 }] }, [2, 6]), null);
    assert.equal(
      exitGuardErrorAt({ InstructionError: [6, { Custom: 6011 }] }, [2, 6]),
      "BelowLowestPrice",
    );
  });

  it("matches the program's Plan::SPACE", () => {
    assert.equal(PLAN_ACCOUNT_BYTES, 411);
  });
});
