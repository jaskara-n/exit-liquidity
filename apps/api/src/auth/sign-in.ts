/**
 * Sign in with a Solana wallet: the server issues a one-time message, the wallet
 * signs it, and the server checks the ed25519 signature against the address.
 * The message follows the Sign-In With Solana (CAIP-122 / EIP-4361) text format.
 */
import { createPublicKey, randomBytes, verify } from "node:crypto";

import bs58 from "bs58";

export const SIGN_IN_TTL_SECONDS = 5 * 60;

export interface SignInRequest {
  address: string;
  nonce: string;
  message: string;
}

export function createSignInRequest(input: {
  address: string;
  webOrigin: string;
  /** The app's cluster (from SOLANA_NETWORK), shown as the message's Chain ID. */
  chainId?: string;
  now?: Date;
}): SignInRequest {
  const now = input.now ?? new Date();
  const origin = new URL(input.webOrigin);
  const nonce = randomBytes(16).toString("hex");
  const expiresAt = new Date(now.getTime() + SIGN_IN_TTL_SECONDS * 1000);

  const message = [
    `${origin.host} wants you to sign in with your Solana account:`,
    input.address,
    "",
    "Sign in to Exit Liquidity. This does not send a transaction or cost any fees.",
    "",
    `URI: ${origin.origin}`,
    "Version: 1",
    ...(input.chainId ? [`Chain ID: ${input.chainId}`] : []),
    `Nonce: ${nonce}`,
    `Issued At: ${now.toISOString()}`,
    `Expiration Time: ${expiresAt.toISOString()}`,
  ].join("\n");

  return { address: input.address, nonce, message };
}

/** Checks an ed25519 signature (base64) over `message` by the wallet `address` (base58). */
export function verifyWalletSignature(
  address: string,
  message: string,
  signatureBase64: string,
): boolean {
  let publicKey: Uint8Array;
  try {
    publicKey = bs58.decode(address);
  } catch {
    return false;
  }
  const signature = Buffer.from(signatureBase64, "base64");
  if (publicKey.length !== 32 || signature.length !== 64) return false;

  const key = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(publicKey).toString("base64url") },
    format: "jwk",
  });
  return verify(null, Buffer.from(message, "utf8"), key, signature);
}
