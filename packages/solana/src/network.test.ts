import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { explorerUrl, isSolanaNetwork, networkLabel } from "./network.ts";

describe("network", () => {
  it("accepts only known cluster names", () => {
    assert.equal(isSolanaNetwork("devnet"), true);
    assert.equal(isSolanaNetwork("mainnet-beta"), true);
    assert.equal(isSolanaNetwork("mainnet"), false);
    assert.equal(isSolanaNetwork(undefined), false);
  });

  it("labels mainnet-beta as mainnet", () => {
    assert.equal(networkLabel("mainnet-beta"), "mainnet");
    assert.equal(networkLabel("devnet"), "devnet");
  });

  it("builds Solana Explorer links for each cluster", () => {
    assert.equal(explorerUrl("tx", "abc", "mainnet-beta"), "https://explorer.solana.com/tx/abc");
    assert.equal(
      explorerUrl("tx", "abc", "devnet"),
      "https://explorer.solana.com/tx/abc?cluster=devnet",
    );
    assert.equal(
      explorerUrl("address", "xyz", "localnet", "http://127.0.0.1:18899"),
      "https://explorer.solana.com/address/xyz?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A18899",
    );
  });
});
