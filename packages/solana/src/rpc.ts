import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
/** Wrapped SOL: native SOL is valued as this mint. */
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWJ5vqoSJ8yWzF6mnaDcEdTMGTnPnPdgasnXWRxdt";
/** Size of an SPL Token account; its rent deposit is what closing it refunds. */
export const TOKEN_ACCOUNT_BYTES = 165;
/** Solana's base fee per signature. */
export const LAMPORTS_PER_SIGNATURE = 5_000;

/** True for a base58 string that decodes to a 32-byte Solana public key. */
export function isSolanaAddress(value: string): boolean {
  if (value.length < 32 || value.length > 44) return false;
  try {
    return bs58.decode(value).length === 32;
  } catch {
    return false;
  }
}

export class SolanaRpcError extends Error {
  /** The JSON-RPC error message when the node answered with an error (e.g. a failed preflight). */
  readonly rpcMessage: string | null;

  constructor(message: string, rpcMessage: string | null = null) {
    super(message);
    this.name = "SolanaRpcError";
    this.rpcMessage = rpcMessage;
  }
}

export async function rpc<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  timeoutMs = 10_000,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    // Timeouts and network failures: report as RPC unavailability, not an internal error.
    throw new SolanaRpcError(
      `Solana RPC ${method} unreachable: ${error instanceof Error ? error.name : "error"}`,
    );
  }
  if (!response.ok) throw new SolanaRpcError(`Solana RPC ${method} failed with ${response.status}`);
  const body = (await response.json()) as { result?: T; error?: { message: string } };
  if (body.error) {
    throw new SolanaRpcError(
      `Solana RPC ${method} error: ${body.error.message}`,
      body.error.message,
    );
  }
  if (body.result === undefined) throw new SolanaRpcError(`Solana RPC ${method}: no result`);
  return body.result;
}

export async function getSolBalance(rpcUrl: string, address: string): Promise<number> {
  const result = await rpc<{ value: number }>(rpcUrl, "getBalance", [address], 5_000);
  return result.value / 1_000_000_000;
}

export interface TokenAccount {
  /** Address of the token account itself. */
  address: string;
  mint: string;
  programId: string;
  /** Raw integer amount as a string. */
  rawAmount: string;
  decimals: number;
  /** Whole-token amount. */
  amount: number;
  /** Lamports held for rent (returned when the account is closed). */
  lamports: number;
  delegate: string | null;
  delegatedRawAmount: string | null;
  isFrozen: boolean;
  /** Wrapped SOL account: closing it returns its SOL. */
  isNative: boolean;
  /** Token-2022 transfer fees withheld in the account: it cannot be closed until harvested. */
  hasWithheldFees: boolean;
}

interface ParsedTokenAccount {
  pubkey: string;
  account: {
    lamports: number;
    data: {
      parsed: {
        info: {
          mint: string;
          state: string;
          delegate?: string;
          delegatedAmount?: { amount: string };
          isNative?: boolean;
          tokenAmount: { amount: string; decimals: number; uiAmountString: string };
          extensions?: { extension: string; state?: { withheldAmount?: number | string } }[];
        };
      };
    };
  };
}

/** Every SPL Token and Token-2022 account the wallet owns, including empty ones. */
export async function getTokenAccounts(rpcUrl: string, owner: string): Promise<TokenAccount[]> {
  const programs = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID];
  const results = await Promise.all(
    programs.map((programId) =>
      rpc<{ value: ParsedTokenAccount[] }>(rpcUrl, "getTokenAccountsByOwner", [
        owner,
        { programId },
        { encoding: "jsonParsed", commitment: "confirmed" },
      ]).then((r) => r.value.map((a) => toTokenAccount(a, programId))),
    ),
  );
  return results.flat();
}

function toTokenAccount(a: ParsedTokenAccount, programId: string): TokenAccount {
  const info = a.account.data.parsed.info;
  return {
    address: a.pubkey,
    mint: info.mint,
    programId,
    rawAmount: info.tokenAmount.amount,
    decimals: info.tokenAmount.decimals,
    amount: Number(info.tokenAmount.uiAmountString),
    lamports: a.account.lamports,
    delegate: info.delegate ?? null,
    delegatedRawAmount: info.delegatedAmount?.amount ?? null,
    isFrozen: info.state === "frozen",
    isNative: info.isNative ?? false,
    hasWithheldFees: (info.extensions ?? []).some(
      (e) => e.extension === "transferFeeAmount" && Number(e.state?.withheldAmount ?? 0) > 0,
    ),
  };
}

export async function getLamports(rpcUrl: string, owner: string): Promise<number> {
  const result = await rpc<{ value: number }>(rpcUrl, "getBalance", [
    owner,
    { commitment: "confirmed" },
  ]);
  return result.value;
}

export async function getMintDecimals(rpcUrl: string, mint: string): Promise<number> {
  const supply = await rpc<{ value: { decimals: number } }>(rpcUrl, "getTokenSupply", [mint]);
  return supply.value.decimals;
}

/** Address of the wallet's associated token account for a mint (where swaps deliver tokens). */
export function associatedTokenAddress(
  owner: string,
  mint: string,
  programId: string = TOKEN_PROGRAM_ID,
): string {
  return getAssociatedTokenAddressSync(
    new PublicKey(mint),
    new PublicKey(owner),
    true,
    new PublicKey(programId),
  ).toBase58();
}

export async function accountExists(rpcUrl: string, address: string): Promise<boolean> {
  const result = await rpc<{ value: unknown }>(rpcUrl, "getAccountInfo", [
    address,
    { encoding: "base64", dataSlice: { offset: 0, length: 0 }, commitment: "confirmed" },
  ]);
  return result.value !== null;
}

/** An account's owner program and data, or null when it doesn't exist. */
export async function getAccount(
  rpcUrl: string,
  address: string,
): Promise<{ owner: string; lamports: number; data: Buffer } | null> {
  const result = await rpc<{
    value: { owner: string; lamports: number; data: [string, string] } | null;
  }>(rpcUrl, "getAccountInfo", [address, { encoding: "base64", commitment: "confirmed" }]);
  if (!result.value) return null;
  return {
    owner: result.value.owner,
    lamports: result.value.lamports,
    data: Buffer.from(result.value.data[0], "base64"),
  };
}

export async function getLatestBlockhash(
  rpcUrl: string,
): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
  const result = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
    rpcUrl,
    "getLatestBlockhash",
    [{ commitment: "confirmed" }],
  );
  return result.value;
}

export async function rentExemptLamports(rpcUrl: string, bytes: number): Promise<number> {
  return rpc<number>(rpcUrl, "getMinimumBalanceForRentExemption", [bytes]);
}

/**
 * The network fee Solana will charge for a serialized (unsigned) transaction,
 * including the priority fee set by its compute-budget instructions.
 */
export async function getFeeForTransaction(
  rpcUrl: string,
  base64Transaction: string,
): Promise<number> {
  const message = messageFromTransaction(Buffer.from(base64Transaction, "base64"));
  const result = await rpc<{ value: number | null }>(rpcUrl, "getFeeForMessage", [
    message.toString("base64"),
    { commitment: "processed" },
  ]);
  if (result.value === null) {
    throw new SolanaRpcError("Solana RPC getFeeForMessage: blockhash expired");
  }
  return result.value;
}

/** A serialized transaction is a compact-u16 signature count, the signatures, then the message. */
export function messageFromTransaction(tx: Uint8Array): Buffer {
  let count = 0;
  let shift = 0;
  let offset = 0;
  for (;;) {
    const byte = tx[offset++];
    if (byte === undefined) throw new Error("Truncated transaction");
    count |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return Buffer.from(tx.subarray(offset + count * 64));
}
