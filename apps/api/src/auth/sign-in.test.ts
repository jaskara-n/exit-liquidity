import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, it } from "node:test";

import bs58 from "bs58";

import { createSignInRequest, verifyWalletSignature } from "./sign-in.ts";

function newWallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const x = publicKey.export({ format: "jwk" }).x!;
  const address = bs58.encode(Buffer.from(x, "base64url"));
  const signMessage = (message: string) =>
    sign(null, Buffer.from(message, "utf8"), privateKey).toString("base64");
  return { address, signMessage };
}

describe("wallet sign-in", () => {
  it("builds a message bound to the web origin, address and a fresh nonce", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const a = createSignInRequest({ address: "Addr", webOrigin: "http://localhost:3000", now });
    const b = createSignInRequest({ address: "Addr", webOrigin: "http://localhost:3000", now });

    assert.match(
      a.message,
      /^localhost:3000 wants you to sign in with your Solana account:\nAddr\n/,
    );
    assert.match(a.message, /Issued At: 2026-12-10T12:00:00.000Z/);
    assert.match(a.message, /Expiration Time: 2026-12-10T12:05:00.000Z/);
    assert.notEqual(a.nonce, b.nonce);
  });

  it("accepts a signature from the wallet that owns the address", () => {
    const wallet = newWallet();
    const { message } = createSignInRequest({
      address: wallet.address,
      webOrigin: "http://localhost:3000",
    });

    assert.equal(verifyWalletSignature(wallet.address, message, wallet.signMessage(message)), true);
  });

  it("rejects a signature from another wallet or over another message", () => {
    const wallet = newWallet();
    const other = newWallet();
    const { message } = createSignInRequest({
      address: wallet.address,
      webOrigin: "http://localhost:3000",
    });

    assert.equal(verifyWalletSignature(wallet.address, message, other.signMessage(message)), false);
    assert.equal(
      verifyWalletSignature(wallet.address, `${message}x`, wallet.signMessage(message)),
      false,
    );
  });

  it("rejects malformed input", () => {
    assert.equal(verifyWalletSignature("not-base58-0OIl", "m", "AAAA"), false);
    assert.equal(verifyWalletSignature(newWallet().address, "m", "AAAA"), false);
  });
});
