/**
 * Clean up: burn dead tokens and close empty token accounts so their rent deposits
 * (about 0.002 SOL each) come back to the wallet. "Dead" means CoinGecko lists no price
 * or no pool liquidity; "low value" still has a small real value and is listed so the
 * user can choose. Every transaction is returned unsigned for the wallet to approve.
 */
import type { TokenMarket } from "@exit-liquidity/coingecko";
import { planAddress } from "@exit-liquidity/exit-guard";
import { valueHolding } from "@exit-liquidity/market";
import { createBurnCheckedInstruction, createCloseAccountInstruction } from "@solana/spl-token";
import { PublicKey, Transaction } from "@solana/web3.js";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { RouteDeps } from "../app.ts";
import { guardConfig } from "../lib/guard.ts";
import { getMarkets } from "../lib/markets.ts";
import {
  getFeeForTransaction,
  getLatestBlockhash,
  getTokenAccounts,
  isSolanaAddress,
  WSOL_MINT,
  type TokenAccount,
} from "../lib/solana.ts";
import { SOURCE } from "./wallets.ts";

const Address = z.string().refine(isSolanaAddress, "Not a Solana address");
const Params = z.object({ address: Address });
const PrepareBody = z.object({ wallet: Address, accounts: z.array(Address).min(1).max(100) });

/** Below this real value ("if sold now") a token is listed as low value. */
export const LOW_VALUE_USD = 1;
/** Burn + close for this many accounts fits one transaction comfortably. */
export const ACCOUNTS_PER_TX = 8;

export type CleanupKind = "empty" | "dead" | "low_value";

export interface CleanupCandidate {
  address: string;
  mint: string;
  symbol: string | null;
  programId: string;
  amount: number;
  rawAmount: string;
  decimals: number;
  rentLamports: number;
  kind: CleanupKind;
  shownValueUsd: number | null;
  ifSoldNowUsd: number | null;
  reason: string;
}

export interface Skipped {
  address: string;
  mint: string;
  symbol: string | null;
  reason: string;
}

/** Sorts a wallet's token accounts into what can be cleaned up and what is left alone. */
export function classifyAccounts(args: {
  accounts: readonly TokenAccount[];
  markets: ReadonlyMap<string, TokenMarket>;
  /** Delegates that belong to auto plans (never burned from under a plan). */
  planDelegates: ReadonlySet<string>;
}): { candidates: CleanupCandidate[]; skipped: Skipped[] } {
  const candidates: CleanupCandidate[] = [];
  const skipped: Skipped[] = [];
  for (const a of args.accounts) {
    const market = args.markets.get(a.mint);
    const symbol = market?.symbol ?? null;
    const skip = (reason: string) =>
      skipped.push({ address: a.address, mint: a.mint, symbol, reason });
    const empty = BigInt(a.rawAmount) === 0n;
    if (a.isFrozen) {
      skip("Frozen by the token's issuer: it can't be burned or closed.");
      continue;
    }
    if (a.hasWithheldFees) {
      skip("Holds withheld Token-2022 transfer fees, so it can't be closed yet.");
      continue;
    }
    if (a.delegate && args.planDelegates.has(a.delegate)) {
      skip("An auto plan has permission to sell from it.");
      continue;
    }
    if (!empty && (a.isNative || a.mint === WSOL_MINT)) {
      skip("Holds wrapped SOL.");
      continue;
    }
    if (!empty && a.decimals === 0 && a.rawAmount === "1") {
      skip("Looks like an NFT.");
      continue;
    }
    const base = {
      address: a.address,
      mint: a.mint,
      symbol,
      programId: a.programId,
      amount: a.amount,
      rawAmount: a.rawAmount,
      decimals: a.decimals,
      rentLamports: a.lamports,
    };
    if (empty) {
      candidates.push({
        ...base,
        kind: "empty",
        shownValueUsd: null,
        ifSoldNowUsd: null,
        reason: "Empty: closing returns its deposit.",
      });
      continue;
    }
    const valued = market ? valueHolding({ mint: a.mint, amount: a.amount }, market) : null;
    if (!valued) {
      candidates.push({
        ...base,
        kind: "dead",
        shownValueUsd: null,
        ifSoldNowUsd: null,
        reason: "CoinGecko lists no price for this token.",
      });
    } else if (valued.noLiquidity) {
      candidates.push({
        ...base,
        kind: "dead",
        shownValueUsd: valued.shownValueUsd,
        ifSoldNowUsd: 0,
        reason: "CoinGecko lists no pool with liquidity to sell it into.",
      });
    } else if (valued.ifSoldNowUsd < LOW_VALUE_USD) {
      candidates.push({
        ...base,
        kind: "low_value",
        shownValueUsd: valued.shownValueUsd,
        ifSoldNowUsd: valued.ifSoldNowUsd,
        reason: `Selling it now would return under $${LOW_VALUE_USD}.`,
      });
    }
  }
  const order: Record<CleanupKind, number> = { empty: 0, dead: 1, low_value: 2 };
  candidates.sort((x, y) => order[x.kind] - order[y.kind] || y.rentLamports - x.rentLamports);
  return { candidates, skipped };
}

export const cleanupRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  const rpcUrl = deps.env.SOLANA_RPC_URL;
  // Plan permissions only exist on the guard's cluster; skip them when that is another cluster.
  const guard = guardConfig(deps.env);
  const appNetwork = deps.env.SOLANA_NETWORK ?? null;
  const programId = guard.network === appNetwork ? guard.programId : null;

  async function scan(wallet: string) {
    const accounts = await getTokenAccounts(rpcUrl, wallet);
    const mints = [...new Set(accounts.map((a) => a.mint))];
    const markets = await getMarkets(deps, [...mints, WSOL_MINT]);
    const owner = new PublicKey(wallet);
    const planDelegates = new Set(
      programId ? mints.map((m) => planAddress(programId, owner, new PublicKey(m)).toBase58()) : [],
    );
    return { ...classifyAccounts({ accounts, markets, planDelegates }), markets };
  }

  app.get("/wallets/:address/cleanup", async (request) => {
    const { address } = Params.parse(request.params);
    const { candidates, skipped, markets } = await scan(address);
    return {
      solPriceUsd: markets.get(WSOL_MINT)?.priceUsd ?? null,
      accounts: candidates,
      skipped,
      totalRentLamports: candidates.reduce((s, c) => s + c.rentLamports, 0),
      source: SOURCE,
    };
  });

  /** Burn (when not empty) and close each chosen account, in batches the wallet signs at once. */
  app.post("/cleanup/prepare", async (request, reply) => {
    const body = PrepareBody.parse(request.body);
    const { candidates } = await scan(body.wallet);
    const byAddress = new Map(candidates.map((c) => [c.address, c]));
    const chosen = [...new Set(body.accounts)].map((a) => byAddress.get(a));
    if (chosen.some((c) => !c)) {
      return reply.code(400).send({
        error: "not_cleanable",
        message: "One of those accounts can't be cleaned up any more. Refresh the list.",
      });
    }
    const owner = new PublicKey(body.wallet);
    const transactions: {
      transaction: string;
      lastValidBlockHeight: number;
      accounts: string[];
    }[] = [];
    let networkFeeLamports = 0;
    const { blockhash, lastValidBlockHeight } = await getLatestBlockhash(rpcUrl);
    for (let i = 0; i < chosen.length; i += ACCOUNTS_PER_TX) {
      const batch = chosen.slice(i, i + ACCOUNTS_PER_TX) as CleanupCandidate[];
      const tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight });
      for (const c of batch) {
        const account = new PublicKey(c.address);
        const tokenProgram = new PublicKey(c.programId);
        if (BigInt(c.rawAmount) > 0n) {
          tx.add(
            createBurnCheckedInstruction(
              account,
              new PublicKey(c.mint),
              owner,
              BigInt(c.rawAmount),
              c.decimals,
              [],
              tokenProgram,
            ),
          );
        }
        tx.add(createCloseAccountInstruction(account, owner, owner, [], tokenProgram));
      }
      const transaction = tx.serialize({ requireAllSignatures: false }).toString("base64");
      networkFeeLamports += await getFeeForTransaction(rpcUrl, transaction);
      transactions.push({
        transaction,
        lastValidBlockHeight,
        accounts: batch.map((c) => c.address),
      });
    }
    return {
      transactions,
      rentLamports: (chosen as CleanupCandidate[]).reduce((s, c) => s + c.rentLamports, 0),
      networkFeeLamports,
    };
  });
};
