import type { TokenMarket } from "@exit-liquidity/coingecko";

import { splitAcrossPools } from "./amm.ts";

export interface Holding {
  mint: string;
  /** Token amount in whole units (already divided by 10^decimals). */
  amount: number;
}

export interface ValuedHolding {
  mint: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  amount: number;
  priceUsd: number;
  /** Amount × CoinGecko price: what wallets display. */
  shownValueUsd: number;
  /** What selling everything right now would return, from CoinGecko pool liquidity. */
  ifSoldNowUsd: number;
  /** shownValueUsd − ifSoldNowUsd. */
  gapUsd: number;
  /** Share of the shown value lost to price impact, 0–1. */
  gapPct: number;
  liquidityUsd: number;
  poolCount: number;
  /** True when the token has a price but CoinGecko lists no pool with liquidity to sell into. */
  noLiquidity: boolean;
}

export interface WalletValuation {
  holdings: ValuedHolding[];
  /** Mints CoinGecko does not list (or lists without a price). Left out of every total. */
  untracked: string[];
  totals: { shownValueUsd: number; ifSoldNowUsd: number; gapUsd: number; gapPct: number };
}

export function valueHolding(holding: Holding, market: TokenMarket): ValuedHolding | null {
  if (market.priceUsd === null || market.priceUsd <= 0) return null;
  const shownValueUsd = holding.amount * market.priceUsd;
  const pools = market.pools.filter((p) => p.reserveUsd > 0);
  const { receiveUsd } = splitAcrossPools(shownValueUsd, pools);
  // A sale never returns more than the shown value (fees and impact only take away).
  const ifSoldNowUsd = Math.min(receiveUsd, shownValueUsd);
  return {
    mint: holding.mint,
    name: market.name,
    symbol: market.symbol,
    imageUrl: market.imageUrl,
    amount: holding.amount,
    priceUsd: market.priceUsd,
    shownValueUsd,
    ifSoldNowUsd,
    gapUsd: shownValueUsd - ifSoldNowUsd,
    gapPct: shownValueUsd > 0 ? 1 - ifSoldNowUsd / shownValueUsd : 0,
    liquidityUsd: pools.reduce((s, p) => s + p.reserveUsd, 0),
    poolCount: pools.length,
    noLiquidity: pools.length === 0,
  };
}

export function valueWallet(
  holdings: readonly Holding[],
  markets: ReadonlyMap<string, TokenMarket>,
): WalletValuation {
  const valued: ValuedHolding[] = [];
  const untracked: string[] = [];
  for (const holding of holdings) {
    const market = markets.get(holding.mint);
    const v = market ? valueHolding(holding, market) : null;
    if (v) valued.push(v);
    else untracked.push(holding.mint);
  }
  valued.sort((a, b) => b.shownValueUsd - a.shownValueUsd);
  const shownValueUsd = valued.reduce((s, h) => s + h.shownValueUsd, 0);
  const ifSoldNowUsd = valued.reduce((s, h) => s + h.ifSoldNowUsd, 0);
  return {
    holdings: valued,
    untracked,
    totals: {
      shownValueUsd,
      ifSoldNowUsd,
      gapUsd: shownValueUsd - ifSoldNowUsd,
      gapPct: shownValueUsd > 0 ? 1 - ifSoldNowUsd / shownValueUsd : 0,
    },
  };
}
