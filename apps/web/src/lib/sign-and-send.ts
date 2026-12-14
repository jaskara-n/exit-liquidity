import { VersionedTransaction } from "@solana/web3.js";

import { api, type TxNetwork } from "./api";
import { EXIT_GUARD_NETWORK, EXIT_GUARD_RPC_URL, SOLANA_NETWORK, SOLANA_RPC_URL } from "./config";
import { explorerUrl } from "./network";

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
  network: TxNetwork = "app",
): Promise<string> {
  onStatus("Waiting for your wallet…");
  const signed = encode((await signTransaction(decodeTransaction(base64))).serialize());
  return relayAndConfirm(signed, lastValidBlockHeight, onStatus, "sale", network);
}

export type SignAllTransactions = <T extends VersionedTransaction>(txs: T[]) => Promise<T[]>;

/**
 * Signs several transactions. With `signAll` the wallet shows ONE prompt; without
 * it each transaction is signed one at a time (`oneAtATime` is true then).
 */
export async function signMany(
  base64s: string[],
  signTransaction: SignTransaction | undefined,
  signAll: SignAllTransactions | undefined,
): Promise<{ signed: string[]; oneAtATime: boolean }> {
  const txs = base64s.map(decodeTransaction);
  if (signAll) {
    const out = await signAll(txs);
    return { signed: out.map((t) => encode(t.serialize())), oneAtATime: false };
  }
  if (!signTransaction) throw new Error("This wallet can't sign transactions for apps.");
  const signed: string[] = [];
  for (const tx of txs) signed.push(encode((await signTransaction(tx)).serialize()));
  return { signed, oneAtATime: true };
}

/**
 * Relays already-signed bytes through our API and keeps re-sending them until the
 * transaction confirms, fails, or its blockhash expires (after which it can never
 * land, so a retry cannot run it twice).
 */
export async function relayAndConfirm(
  signed: string,
  lastValidBlockHeight: number,
  onStatus: (status: string, signature?: string) => void,
  what = "sale",
  network: TxNetwork = "app",
): Promise<string> {
  onStatus("Sending to Solana…");
  const { signature } = await api.sendTransaction(signed, network);
  onStatus("Confirming on Solana…", signature);

  for (let attempt = 1; ; attempt++) {
    await new Promise((r) => setTimeout(r, 2_000));
    const status = await api.transactionStatus(signature, network).catch(() => null);
    if (!status) continue;
    if (status.status === "failed") throw new Error(`The ${what} failed on-chain: ${status.error}`);
    if (status.status === "confirmed" || status.status === "finalized") return signature;
    if (status.blockHeight > lastValidBlockHeight) {
      throw what === "sale"
        ? new SaleExpiredError()
        : new Error(
            `The ${what} expired without landing on Solana. Nothing changed: it is safe to try again.`,
          );
    }
    // Validators drop transactions under load; re-sending the same signed bytes is safe.
    if (attempt % 2 === 0) await api.sendTransaction(signed, network).catch(() => undefined);
  }
}

/** Solana Explorer links on the app's cluster, or on the exit-guard program's with "guard". */
export const explorerTx = (signature: string, network: TxNetwork = "app") =>
  network === "guard"
    ? explorerUrl("tx", signature, EXIT_GUARD_NETWORK, EXIT_GUARD_RPC_URL)
    : explorerUrl("tx", signature, SOLANA_NETWORK, SOLANA_RPC_URL);
export const explorerAccount = (address: string, network: TxNetwork = "app") =>
  network === "guard"
    ? explorerUrl("address", address, EXIT_GUARD_NETWORK, EXIT_GUARD_RPC_URL)
    : explorerUrl("address", address, SOLANA_NETWORK, SOLANA_RPC_URL);
