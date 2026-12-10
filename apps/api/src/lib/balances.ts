import { getLamports, getMintDecimals, getTokenAccounts, WSOL_MINT } from "./solana.ts";

export interface WalletHolding {
  mint: string;
  amount: number;
  /** Amount held in accounts that are not frozen: a frozen account cannot sell. */
  sellableAmount: number;
  decimals: number;
  rawAmount: string;
  /** True when the balance includes the wallet's native SOL. */
  native: boolean;
}

/**
 * Fungible balances by mint: native SOL (as wrapped SOL) plus every token with a
 * non-zero balance. NFTs (0 decimals, amount 1) are skipped: they do not trade in pools.
 */
export async function getWalletHoldings(rpcUrl: string, owner: string): Promise<WalletHolding[]> {
  const [lamports, accounts] = await Promise.all([
    getLamports(rpcUrl, owner),
    getTokenAccounts(rpcUrl, owner),
  ]);

  const byMint = new Map<string, WalletHolding>();
  for (const account of accounts) {
    if (account.rawAmount === "0") continue;
    if (account.decimals === 0 && account.rawAmount === "1") continue;
    const sellable = account.isFrozen ? 0 : account.amount;
    const existing = byMint.get(account.mint);
    if (existing) {
      existing.rawAmount = (BigInt(existing.rawAmount) + BigInt(account.rawAmount)).toString();
      existing.amount += account.amount;
      existing.sellableAmount += sellable;
    } else {
      byMint.set(account.mint, {
        mint: account.mint,
        amount: account.amount,
        sellableAmount: sellable,
        decimals: account.decimals,
        rawAmount: account.rawAmount,
        native: false,
      });
    }
  }

  if (lamports > 0) {
    const sol = lamports / 1e9;
    const wrapped = byMint.get(WSOL_MINT);
    if (wrapped) {
      wrapped.amount += sol;
      wrapped.sellableAmount += sol;
      wrapped.rawAmount = (BigInt(wrapped.rawAmount) + BigInt(lamports)).toString();
      wrapped.native = true;
    } else {
      byMint.set(WSOL_MINT, {
        mint: WSOL_MINT,
        amount: sol,
        sellableAmount: sol,
        decimals: 9,
        rawAmount: String(lamports),
        native: true,
      });
    }
  }
  return [...byMint.values()];
}

export interface TokenBalance {
  mint: string;
  decimals: number;
  rawAmount: string;
  amount: number;
  /** Raw amount in accounts that are not frozen. */
  sellableRawAmount: string;
  sellableAmount: number;
  frozen: boolean;
}

/** One token's balance across the wallet's accounts (native SOL for the wSOL mint). */
export async function getTokenBalance(
  rpcUrl: string,
  owner: string,
  mint: string,
): Promise<TokenBalance> {
  if (mint === WSOL_MINT) {
    const lamports = await getLamports(rpcUrl, owner);
    return {
      mint,
      decimals: 9,
      rawAmount: String(lamports),
      amount: lamports / 1e9,
      sellableRawAmount: String(lamports),
      sellableAmount: lamports / 1e9,
      frozen: false,
    };
  }
  const accounts = (await getTokenAccounts(rpcUrl, owner)).filter((a) => a.mint === mint);
  const decimals = accounts[0]?.decimals ?? (await getMintDecimals(rpcUrl, mint));
  let raw = 0n;
  let sellable = 0n;
  for (const a of accounts) {
    raw += BigInt(a.rawAmount);
    if (!a.isFrozen) sellable += BigInt(a.rawAmount);
  }
  return {
    mint,
    decimals,
    rawAmount: raw.toString(),
    amount: Number(raw) / 10 ** decimals,
    sellableRawAmount: sellable.toString(),
    sellableAmount: Number(sellable) / 10 ** decimals,
    frozen: accounts.some((a) => a.isFrozen),
  };
}
