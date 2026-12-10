import { valueWallet, type WalletValuation } from "@exit-liquidity/market";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { AppDeps } from "../app.ts";
import { getWalletHoldings } from "../lib/balances.ts";
import { cached } from "../lib/cache.ts";
import { getMarkets } from "../lib/markets.ts";
import { isSolanaAddress } from "../lib/solana.ts";

const Params = z.object({ address: z.string().refine(isSolanaAddress, "Not a Solana address") });

export const SOURCE = "CoinGecko API";

/** 300 tokens = at most 10 CoinGecko multi calls per uncached wallet load. */
export const MAX_PRICED_TOKENS = 300;
/** A whole valuation is reused for this long, so repeated loads of one wallet cost nothing. */
const VALUATION_TTL_SECONDS = 30;

export interface RealValue extends WalletValuation {
  address: string;
  untrackedCount: number;
  /** Tokens beyond the cap that were not looked up at all (only very large wallets). */
  notCheckedCount: number;
  asOf: string;
  source: string;
}

/** Shown value vs "if you sold now" for any wallet: balances from Solana, prices and pools from CoinGecko. */
export async function walletRealValue(
  deps: Pick<AppDeps, "env" | "redis" | "coingecko">,
  address: string,
): Promise<RealValue> {
  return cached(deps.redis, `real-value:${address}`, VALUATION_TTL_SECONDS, async () => {
    const all = await getWalletHoldings(deps.env.SOLANA_RPC_URL, address);
    // Native SOL first, then by whole-token amount; very large wallets are capped.
    const holdings = [...all]
      .sort((a, b) => Number(b.native) - Number(a.native) || b.amount - a.amount)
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
      notCheckedCount: all.length - holdings.length,
      asOf: new Date().toISOString(),
      source: SOURCE,
    };
  });
}

/** Public data, so no sign-in is needed (also used by Explore). */
export const walletRoutes: FastifyPluginAsync<AppDeps> = async (app, deps) => {
  app.get("/wallets/:address/real-value", async (request) => {
    const { address } = Params.parse(request.params);
    return walletRealValue(deps, address);
  });
};
