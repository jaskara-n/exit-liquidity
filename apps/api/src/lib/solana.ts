import bs58 from "bs58";

export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
/** Wrapped SOL: native SOL is valued as this mint. */
export const WSOL_MINT = "So11111111111111111111111111111111111111112";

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
  constructor(message: string) {
    super(message);
    this.name = "SolanaRpcError";
  }
}

export async function rpc<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  timeoutMs = 10_000,
): Promise<T> {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new SolanaRpcError(`Solana RPC ${method} failed with ${response.status}`);
  const body = (await response.json()) as { result?: T; error?: { message: string } };
  if (body.error || body.result === undefined) {
    throw new SolanaRpcError(`Solana RPC ${method} error: ${body.error?.message ?? "no result"}`);
  }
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
          tokenAmount: { amount: string; decimals: number; uiAmountString: string };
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
  };
}

export interface WalletHolding {
  mint: string;
  amount: number;
  decimals: number;
  rawAmount: string;
  /** True for the wallet's native SOL balance. */
  native: boolean;
}

/**
 * Fungible balances by mint: native SOL (as wrapped SOL) plus every token with a
 * non-zero balance. NFTs (0 decimals, amount 1) are skipped: they are not tokens
 * that trade in pools.
 */
export async function getWalletHoldings(rpcUrl: string, owner: string): Promise<WalletHolding[]> {
  const [lamports, accounts] = await Promise.all([
    rpc<{ value: number }>(rpcUrl, "getBalance", [owner, { commitment: "confirmed" }]).then(
      (r) => r.value,
    ),
    getTokenAccounts(rpcUrl, owner),
  ]);

  const byMint = new Map<string, WalletHolding>();
  for (const account of accounts) {
    if (account.rawAmount === "0") continue;
    if (account.decimals === 0 && account.rawAmount === "1") continue;
    const existing = byMint.get(account.mint);
    if (existing) {
      const raw = BigInt(existing.rawAmount) + BigInt(account.rawAmount);
      existing.rawAmount = raw.toString();
      existing.amount += account.amount;
    } else {
      byMint.set(account.mint, {
        mint: account.mint,
        amount: account.amount,
        decimals: account.decimals,
        rawAmount: account.rawAmount,
        native: false,
      });
    }
  }

  const holdings = [...byMint.values()];
  if (lamports > 0) {
    const wrapped = byMint.get(WSOL_MINT);
    if (wrapped) {
      wrapped.amount += lamports / 1e9;
      wrapped.rawAmount = (BigInt(wrapped.rawAmount) + BigInt(lamports)).toString();
    } else {
      holdings.push({
        mint: WSOL_MINT,
        amount: lamports / 1e9,
        decimals: 9,
        rawAmount: String(lamports),
        native: true,
      });
    }
  }
  return holdings;
}
