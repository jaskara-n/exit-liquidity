import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { DEFAULT_PROGRAM_ID } from "@exit-liquidity/exit-guard";

import { fakeRpc, testEnv } from "../test-helpers.ts";
import { createGuardCheck, guardConfig } from "./guard.ts";

const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
let deployed = false;
const rpc = await fakeRpc((method, params) => {
  if (method !== "getAccountInfo") throw new Error(`unexpected ${method}`);
  if (deployed && params[0] === DEFAULT_PROGRAM_ID) {
    return { value: { owner: LOADER, lamports: 1, data: ["", "base64"] } };
  }
  return { value: null };
});
after(() => rpc.close());

describe("exit-guard config", () => {
  it("reads the guard's cluster, RPC and program from env, separate from the app's", () => {
    const guard = guardConfig(
      testEnv({
        SOLANA_NETWORK: "mainnet-beta",
        EXIT_GUARD_NETWORK: "devnet",
        EXIT_GUARD_RPC_URL: "https://guard.example",
        EXIT_GUARD_OUTPUT_MINT: "So11111111111111111111111111111111111111112",
      }),
    );
    assert.equal(guard.network, "devnet");
    assert.equal(guard.rpcUrl, "https://guard.example");
    assert.equal(guard.programId?.toBase58(), DEFAULT_PROGRAM_ID);
    assert.equal(guard.outputMint, "So11111111111111111111111111111111111111112");
  });

  it("turns auto mode off without a program id", () => {
    assert.equal(guardConfig(testEnv({ EXIT_GUARD_PROGRAM_ID: undefined })).programId, null);
  });

  it("refuses plans where the program is not deployed (e.g. mainnet before its deploy)", async () => {
    const env = testEnv({ EXIT_GUARD_NETWORK: "mainnet-beta", EXIT_GUARD_RPC_URL: rpc.url });
    deployed = false;
    const missing = await createGuardCheck(guardConfig(env), 0)();
    assert.match(missing ?? "", /not deployed on mainnet/);
    deployed = true;
    assert.equal(await createGuardCheck(guardConfig(env), 0)(), null);
  });
});
