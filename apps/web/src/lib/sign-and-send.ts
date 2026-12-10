import { VersionedTransaction } from "@solana/web3.js";

import { api } from "./api";

export type SignTransaction = <T extends VersionedTransaction>(tx: T) => Promise<T>;

export function decodeTransaction(base64: string): VersionedTransaction {
  return VersionedTransaction.deserialize(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
}

function encode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export class SaleExpiredError extends Error {
  constructor() {
    super("The sale expired without landing on Solana. Nothing was sold: it is safe to try again.");
    this.name = "SaleExpiredError";
  }
}

/**
 * Asks the user's wallet to approve the transaction, relays the signed bytes to
 * Solana through our API, and keeps re-sending the same bytes until it confirms,
 * fails, or its blockhash expires (after which it can never land, so a retry
 * cannot sell twice).
 */
export async function signAndSend(
  base64: string,
  lastValidBlockHeight: number,
  signTransaction: SignTransaction,
  onStatus: (status: string, signature?: string) => void,
): Promise<string> {
  onStatus("Waiting for your wallet…");
  const signed = encode((await signTransaction(decodeTransaction(base64))).serialize());
  onStatus("Sending to Solana…");
  const { signature } = await api.sendTransaction(signed);
  onStatus("Confirming on Solana…", signature);

  for (let attempt = 1; ; attempt++) {
    await new Promise((r) => setTimeout(r, 2_000));
    const status = await api.transactionStatus(signature).catch(() => null);
    if (!status) continue;
    if (status.status === "failed") throw new Error(`The sale failed on-chain: ${status.error}`);
    if (status.status === "confirmed" || status.status === "finalized") return signature;
    if (status.blockHeight > lastValidBlockHeight) throw new SaleExpiredError();
    // Validators drop transactions under load; re-sending the same signed bytes is safe.
    if (attempt % 2 === 0) await api.sendTransaction(signed).catch(() => undefined);
  }
}

export const explorerTx = (signature: string) => `https://solscan.io/tx/${signature}`;
export const explorerAccount = (address: string) => `https://solscan.io/account/${address}`;
