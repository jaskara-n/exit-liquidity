/**
 * While holding: a wallet's risk score, its real profit and loss, and its place in the
 * exit line. Everything is computed from CoinGecko data (token info, wallet PnL, top
 * holders, pools) and the wallet's balances; nothing here is estimated from elsewhere.
 */
import type { Pool, TokenInfo, TopHolder, WalletPnl } from "@exit-liquidity/coingecko";

import { liquidPools, poolDepthUsd } from "./amm.ts";
import type { ValuedHolding, WalletValuation } from "./valuation.ts";

export interface RiskFactor {
  key: "exit_loss" | "holder_concentration" | "contract" | "portfolio_concentration";
  label: string;
  /** 0–100, higher is riskier. */
  value: number;
  weightPct: number;
  detail: string;
}

export interface TokenRisk {
  mint: string;
  symbol: string;
  score: number;
  valueUsd: number;
  reasons: string[];
}

export interface WalletRisk {
  score: number;
  level: "low" | "medium" | "high";
  factors: RiskFactor[];
  tokens: TokenRisk[];
}

const WEIGHTS = {
  exit_loss: 35,
  holder_concentration: 20,
  contract: 25,
  portfolio_concentration: 20,
} as const;

const clamp = (n: number) => Math.max(0, Math.min(100, n));
const pct = (n: number) => `${Math.round(n)}%`;

/** Losing half the shown value to price impact (or more) scores 100. */
export const exitLossRisk = (gapPct: number) => clamp(gapPct * 200);

/** Share of supply held by the 10 largest holders, from CoinGecko's holder distribution. */
export function top10Share(info: TokenInfo | null): number | null {
  const bucket = info?.holdersDistribution.find((b) => b.key === "top_10");
  return bucket ? bucket.pct : null;
}

/** 100 for a honeypot; 50 each for a live mint or freeze authority. Null when CoinGecko says nothing. */
export function contractRisk(info: TokenInfo | null): { value: number; reasons: string[] } | null {
  if (!info) return null;
  const known = [info.isHoneypot, info.mintable, info.freezable].some((v) => v !== null);
  if (!known) return null;
  const reasons: string[] = [];
  if (info.isHoneypot) reasons.push("flagged as a honeypot (it may not be sellable)");
  if (info.mintable) reasons.push("new tokens can still be minted");
  if (info.freezable) reasons.push("holders' accounts can be frozen");
  const value = info.isHoneypot ? 100 : (info.mintable ? 50 : 0) + (info.freezable ? 50 : 0);
  return { value: clamp(value), reasons };
}

export function tokenRisk(holding: ValuedHolding, info: TokenInfo | null): TokenRisk {
  const parts: { value: number; weight: number }[] = [
    { value: exitLossRisk(holding.gapPct), weight: WEIGHTS.exit_loss },
  ];
  const reasons: string[] = [];
  if (holding.gapPct >= 0.05) {
    reasons.push(`selling now loses ${pct(holding.gapPct * 100)} of the shown value`);
  }
  if (holding.noLiquidity) reasons.push("no pool liquidity to sell into");
  const top10 = top10Share(info);
  if (top10 !== null) {
    parts.push({ value: clamp(top10), weight: WEIGHTS.holder_concentration });
    if (top10 >= 50) reasons.push(`top 10 holders own ${pct(top10)}`);
  }
  const contract = contractRisk(info);
  if (contract) {
    parts.push({ value: contract.value, weight: WEIGHTS.contract });
    reasons.push(...contract.reasons);
  }
  const weight = parts.reduce((s, p) => s + p.weight, 0);
  const score = Math.round(parts.reduce((s, p) => s + p.value * p.weight, 0) / weight);
  return {
    mint: holding.mint,
    symbol: holding.symbol,
    score,
    valueUsd: holding.shownValueUsd,
    reasons,
  };
}

export function riskLevel(score: number): WalletRisk["level"] {
  return score < 34 ? "low" : score < 67 ? "medium" : "high";
}

/**
 * Wallet risk: each factor is the shown-value-weighted average over the tokens CoinGecko
 * has data for, then the factors are combined with fixed weights. Untracked tokens have
 * no price, so they carry no weight.
 */
export function walletRisk(
  valuation: WalletValuation,
  infos: ReadonlyMap<string, TokenInfo | null>,
): WalletRisk {
  const held = valuation.holdings.filter((h) => h.shownValueUsd > 0);
  const total = held.reduce((s, h) => s + h.shownValueUsd, 0);
  const weighted = (pick: (h: ValuedHolding) => number | null) => {
    let sum = 0;
    let weight = 0;
    for (const h of held) {
      const v = pick(h);
      if (v === null) continue;
      sum += v * h.shownValueUsd;
      weight += h.shownValueUsd;
    }
    return weight > 0 ? { value: sum / weight, coveredUsd: weight } : null;
  };

  const exit = weighted((h) => exitLossRisk(h.gapPct));
  const holders = weighted((h) => top10Share(infos.get(h.mint) ?? null));
  const contract = weighted((h) => contractRisk(infos.get(h.mint) ?? null)?.value ?? null);
  const largest = held.reduce((m, h) => Math.max(m, h.shownValueUsd), 0);
  const largestShare = total > 0 ? (largest / total) * 100 : 0;
  const covered = (c: { coveredUsd: number } | null) =>
    total > 0 && c ? pct((c.coveredUsd / total) * 100) : "0%";

  const factors: RiskFactor[] = [
    {
      key: "exit_loss",
      label: "Loss if you sold now",
      value: Math.round(exit?.value ?? 0),
      weightPct: WEIGHTS.exit_loss,
      detail: `Selling everything now would return ${pct(
        (1 - valuation.totals.gapPct) * 100,
      )} of the shown value.`,
    },
    {
      key: "holder_concentration",
      label: "Holder concentration",
      value: Math.round(holders?.value ?? 0),
      weightPct: holders ? WEIGHTS.holder_concentration : 0,
      detail: holders
        ? `Top 10 holders own ${pct(holders.value)} of supply on average (covers ${covered(holders)} of your value).`
        : "CoinGecko has no holder distribution for these tokens, so this is not counted.",
    },
    {
      key: "contract",
      label: "Token contract",
      value: Math.round(contract?.value ?? 0),
      weightPct: contract ? WEIGHTS.contract : 0,
      detail: contract
        ? `Honeypot, mint and freeze checks from CoinGecko (covers ${covered(contract)} of your value).`
        : "CoinGecko has no contract checks for these tokens, so this is not counted.",
    },
    {
      key: "portfolio_concentration",
      label: "Largest holding",
      value: Math.round(largestShare),
      weightPct: WEIGHTS.portfolio_concentration,
      detail: `Your largest holding is ${pct(largestShare)} of your shown value.`,
    },
  ];
  // Missing data is left out rather than scored as safe: the score is the weighted
  // average of the factors CoinGecko has data for (as for a single token).
  const weightSum = factors.reduce((s, f) => s + f.weightPct, 0);
  const score =
    weightSum > 0
      ? Math.round(factors.reduce((s, f) => s + f.value * f.weightPct, 0) / weightSum)
      : 0;
  const tokens = held
    .map((h) => tokenRisk(h, infos.get(h.mint) ?? null))
    .sort((a, b) => b.score - a.score || b.valueUsd - a.valueUsd);
  return { score, level: riskLevel(score), factors, tokens };
}

export interface TokenPnl {
  mint: string;
  symbol: string;
  /** Average buy price × amount still held (average-cost method). */
  costBasisUsd: number;
  realizedUsd: number;
  shownValueUsd: number;
  realValueUsd: number;
  shownPnlUsd: number;
  realPnlUsd: number;
}

export interface RealPnl {
  available: boolean;
  reason: string | null;
  realizedUsd: number | null;
  shownUnrealizedUsd: number | null;
  realUnrealizedUsd: number | null;
  tokens: TokenPnl[];
}

/**
 * Real profit/loss: CoinGecko's average buy price for each held token gives the cost
 * of what is still held; the shown P/L values it at the price, the real P/L at what
 * selling now would return.
 */
export function realPnl(valuation: WalletValuation, pnl: WalletPnl | null): RealPnl {
  if (!pnl) {
    return {
      available: false,
      reason:
        "CoinGecko's wallet profit/loss is not available with this API plan or for this wallet.",
      realizedUsd: null,
      shownUnrealizedUsd: null,
      realUnrealizedUsd: null,
      tokens: [],
    };
  }
  const byMint = new Map(pnl.tokens.map((t) => [t.address, t]));
  const tokens: TokenPnl[] = [];
  for (const h of valuation.holdings) {
    const t = byMint.get(h.mint);
    if (!t || t.averageBuyPriceUsd === null) continue;
    const costBasisUsd = t.averageBuyPriceUsd * h.amount;
    tokens.push({
      mint: h.mint,
      symbol: h.symbol,
      costBasisUsd,
      realizedUsd: t.realizedPnlUsd,
      shownValueUsd: h.shownValueUsd,
      realValueUsd: h.ifSoldNowUsd,
      shownPnlUsd: h.shownValueUsd - costBasisUsd,
      realPnlUsd: h.ifSoldNowUsd - costBasisUsd,
    });
  }
  tokens.sort((a, b) => a.realPnlUsd - b.realPnlUsd);
  return {
    available: true,
    reason:
      tokens.length === 0 ? "CoinGecko has no buy history for the tokens you hold now." : null,
    realizedUsd: pnl.realizedPnlUsd ?? pnl.tokens.reduce((s, t) => s + t.realizedPnlUsd, 0),
    shownUnrealizedUsd: tokens.reduce((s, t) => s + t.shownPnlUsd, 0),
    realUnrealizedUsd: tokens.reduce((s, t) => s + t.realPnlUsd, 0),
    tokens,
  };
}

export interface ExitLine {
  available: boolean;
  reason: string | null;
  /** Your place among the holders checked, by amount; null when you are beyond them. */
  rank: number | null;
  holdersChecked: number;
  aheadCount: number;
  aheadAmount: number;
  aheadValueUsd: number;
  yourAmount: number;
  yourValueUsd: number;
  poolLiquidityUsd: number;
  /** If every holder ahead sold first into the same pools, then you sold. */
  ifAheadSellFirst: { yourReceiveUsd: number; poolLeftUsd: number } | null;
}

/**
 * The exit line: holders with more of the token than you sell into the same pools.
 * Pools are combined as one constant-product pool holding half their USD reserve on
 * each side (the same model as every other estimate here; before fees).
 */
export function exitLine(args: {
  wallet: string;
  mint: string;
  yourAmount: number;
  priceUsd: number;
  holders: TopHolder[] | null;
  pools: readonly Pool[];
}): ExitLine {
  const pools = liquidPools(args.mint, args.pools);
  const poolLiquidityUsd = pools.reduce((s, p) => s + p.reserveUsd, 0);
  const yourValueUsd = args.yourAmount * args.priceUsd;
  const base = {
    yourAmount: args.yourAmount,
    yourValueUsd,
    poolLiquidityUsd,
  };
  if (!args.holders || args.holders.length === 0) {
    return {
      ...base,
      available: false,
      reason: "CoinGecko's top holders are not available with this API plan or for this token.",
      rank: null,
      holdersChecked: 0,
      aheadCount: 0,
      aheadAmount: 0,
      aheadValueUsd: 0,
      ifAheadSellFirst: null,
    };
  }
  const others = args.holders.filter((h) => h.address !== args.wallet && h.amount !== null);
  const ahead = others.filter((h) => (h.amount ?? 0) > args.yourAmount);
  const listed = args.holders.some((h) => h.address === args.wallet);
  // The list reaches down to you when you are in it, or someone in it holds less than you.
  const covered = listed || others.some((h) => (h.amount ?? 0) <= args.yourAmount);
  const aheadAmount = ahead.reduce((s, h) => s + (h.amount ?? 0), 0);

  let ifAheadSellFirst: ExitLine["ifAheadSellFirst"] = null;
  const depthUsd = pools.reduce((s, p) => s + poolDepthUsd(p), 0);
  if (depthUsd > 0 && args.priceUsd > 0) {
    // Token side T tokens, quote side Q dollars, T·Q constant.
    const t = depthUsd / args.priceUsd;
    const q = depthUsd;
    const tAfter = t + aheadAmount;
    const qAfter = (t * q) / tAfter;
    const yourReceiveUsd = (qAfter * args.yourAmount) / (tAfter + args.yourAmount);
    ifAheadSellFirst = { yourReceiveUsd, poolLeftUsd: qAfter };
  }
  return {
    ...base,
    available: true,
    reason: null,
    rank: covered ? ahead.length + 1 : null,
    holdersChecked: args.holders.length,
    aheadCount: ahead.length,
    aheadAmount,
    aheadValueUsd: aheadAmount * args.priceUsd,
    ifAheadSellFirst,
  };
}
