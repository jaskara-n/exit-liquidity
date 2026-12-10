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

/**
 * Asks the user's wallet to approve the transaction, relays the signed bytes to
 * Solana through our API, and waits until it is confirmed or fails.
 */
export async function signAndSend(
  base64: string,
  signTransaction: SignTransaction,
  onStatus: (status: string, signature?: string) => void,
): Promise<string> {
  onStatus("Waiting for your wallet…");
  const signed = await signTransaction(decodeTransaction(base64));
  onStatus("Sending to Solana…");
  const { signature } = await api.sendTransaction(encode(signed.serialize()));
  onStatus("Confirming on Solana…", signature);

  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2_000));
    const status = await api.transactionStatus(signature).catch(() => null);
    if (!status) continue;
    if (status.status === "failed") throw new Error(`Transaction failed on-chain: ${status.error}`);
    if (status.status === "confirmed" || status.status === "finalized") return signature;
  }
  throw new Error("Not confirmed within 90 seconds. Check the explorer link before trying again.");
}

export const explorerTx = (signature: string) => `https://solscan.io/tx/${signature}`;
