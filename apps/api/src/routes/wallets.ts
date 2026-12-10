import { valueWallet } from "@exit-liquidity/market";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { AppDeps } from "../app.ts";
import { getMarkets } from "../lib/markets.ts";
import { getWalletHoldings, isSolanaAddress } from "../lib/solana.ts";

const Params = z.object({ address: z.string().refine(isSolanaAddress, "Not a Solana address") });

export const SOURCE = "CoinGecko API";

/** 300 tokens = 10 CoinGecko multi calls per uncached wallet load. */
export const MAX_PRICED_TOKENS = 300;

function compareRaw(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x === y ? 0 : x > y ? 1 : -1;
}

/**
 * Real value of any wallet: balances from Solana, prices and pool liquidity from
 * CoinGecko. Public data, so no sign-in is needed (also used by Explore).
 */
export const walletRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.get("/wallets/:address/real-value", async (request) => {
    const { address } = Params.parse(request.params);
    const all = await getWalletHoldings(deps.env.SOLANA_RPC_URL, address);
    // Native SOL first, then by raw balance; very large wallets are capped to bound CoinGecko calls.
    const holdings = [...all]
      .sort((a, b) => Number(b.native) - Number(a.native) || compareRaw(b.rawAmount, a.rawAmount))
      .slice(0, MAX_PRICED_TOKENS);
    const markets = await getMarkets(
      deps,
      holdings.map((h) => h.mint),
    );
    const valuation = valueWallet(holdings, markets);
    return {
      address,
      ...valuation,
      untrackedCount: valuation.untracked.length,
      /** Tokens beyond the cap that were not looked up at all (only very large wallets). */
      notCheckedCount: all.length - holdings.length,
      asOf: new Date().toISOString(),
      source: SOURCE,
    };
  });
};
