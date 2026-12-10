/**
 * Sale and purchase estimates from CoinGecko pool liquidity.
 *
 * Each pool is modelled as a constant-product pool holding half its USD reserve on
 * each side. Selling `v` dollars of the token (valued at the current price) into a
 * pool whose token side holds `x` dollars returns `x * v / (x + v)` dollars.
 *
 * Splitting one sale across pools in proportion to their depth is optimal for that
 * model and returns `X * v / (X + v)`, where `X` is the summed token-side depth: the
 * pools behave like one pool with their combined reserves. A pool's swap fee is
 * applied when CoinGecko reports `pool_fee_percentage`; otherwise the estimate is
 * before fees. The live Jupiter quote shown before signing includes every fee.
 */
import type { Pool } from "@exit-liquidity/coingecko";

/** Share of output kept after the pool's swap fee (1 when CoinGecko does not report a fee). */
export function afterFee(pool: Pick<Pool, "feePct">): number {
  return pool.feePct !== null && pool.feePct >= 0 && pool.feePct < 100 ? 1 - pool.feePct / 100 : 1;
}

/**
 * Tokens a sale can be paid out in at face value: SOL (wrapped), USDC and USDT.
 * A pool pairing the token with another long-tail token pays out in something
 * that itself can't be sold at its price, so it is only used as a last resort.
 */
export const LIQUID_QUOTE_MINTS: ReadonlySet<string> = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWJ5vqoSJ8yWzF6mnaDcEdTMGTnPnPdgasnXWRxdt",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

/**
 * Pools with liquidity that pay out in SOL, USDC or USDT for `mint`. Falls back to
 * every pool with liquidity when none does. Pools whose tokens CoinGecko didn't
 * report are kept.
 */
export function liquidPools(mint: string, pools: readonly Pool[]): Pool[] {
  const withLiquidity = pools.filter((p) => p.reserveUsd > 0);
  const paired = withLiquidity.filter((p) => {
    if (p.baseTokenAddress === null || p.quoteTokenAddress === null) return true;
    const other = p.baseTokenAddress === mint ? p.quoteTokenAddress : p.baseTokenAddress;
    return LIQUID_QUOTE_MINTS.has(other) || mint === other;
  });
  return paired.length > 0 ? paired : withLiquidity;
}

/** Token-side depth of a pool in USD: half of CoinGecko's `reserve_in_usd`. */
export function poolDepthUsd(pool: Pick<Pool, "reserveUsd">): number {
  return Math.max(0, pool.reserveUsd) / 2;
}

export function totalDepthUsd(pools: readonly Pick<Pool, "reserveUsd">[]): number {
  return pools.reduce((sum, p) => sum + poolDepthUsd(p), 0);
}

/** Dollars received for selling `valueUsd` (at current price) into a pool of token-side depth `depthUsd`. */
export function sellIntoDepth(valueUsd: number, depthUsd: number): number {
  if (valueUsd <= 0 || depthUsd <= 0) return 0;
  return (depthUsd * valueUsd) / (depthUsd + valueUsd);
}

/** Price impact (fraction of value lost) of that sale. */
export function sellImpact(valueUsd: number, depthUsd: number): number {
  if (valueUsd <= 0) return 0;
  if (depthUsd <= 0) return 1;
  return 1 - sellIntoDepth(valueUsd, depthUsd) / valueUsd;
}

export interface PoolSlice {
  poolAddress: string;
  poolName: string;
  dex: string | null;
  /** Share of the sale routed to this pool (0–1). */
  share: number;
  sellValueUsd: number;
  receiveUsd: number;
}

/** Best split of one sale across pools (proportional to depth) and what each part returns. */
export function splitAcrossPools(
  valueUsd: number,
  pools: readonly Pool[],
): { receiveUsd: number; slices: PoolSlice[] } {
  const depth = totalDepthUsd(pools);
  if (depth <= 0 || valueUsd <= 0) return { receiveUsd: 0, slices: [] };
  const slices = pools
    .filter((p) => poolDepthUsd(p) > 0)
    .map((p) => {
      const share = poolDepthUsd(p) / depth;
      const sellValueUsd = valueUsd * share;
      return {
        poolAddress: p.address,
        poolName: p.name,
        dex: p.dex,
        share,
        sellValueUsd,
        receiveUsd: sellIntoDepth(sellValueUsd, poolDepthUsd(p)) * afterFee(p),
      };
    });
  return { receiveUsd: slices.reduce((s, x) => s + x.receiveUsd, 0), slices };
}

/**
 * Buy `amountUsd` now, then sell the tokens back once the price has returned to
 * where it was. Price impact is paid twice, and in the constant-product model the
 * return simplifies to `amountUsd * X / (X + 2 * amountUsd)`.
 */
export function roundTripReturnUsd(amountUsd: number, depthUsd: number): number {
  if (amountUsd <= 0 || depthUsd <= 0) return 0;
  const tokensWorth = sellIntoDepth(amountUsd, depthUsd); // value of tokens received, at the pre-trade price
  return sellIntoDepth(tokensWorth, depthUsd);
}

/** Largest purchase whose round trip loses at most `maxLoss` (a fraction, e.g. 0.02). */
export function safeBuySizeUsd(depthUsd: number, maxLoss: number): number {
  if (depthUsd <= 0 || maxLoss <= 0 || maxLoss >= 1) return 0;
  return (depthUsd * maxLoss) / (2 * (1 - maxLoss));
}

/** Largest sale (in USD at current price) whose price impact stays at or below `maxImpact`. */
export function maxSaleForImpactUsd(depthUsd: number, maxImpact: number): number {
  if (depthUsd <= 0 || maxImpact <= 0 || maxImpact >= 1) return 0;
  return (depthUsd * maxImpact) / (1 - maxImpact);
}
