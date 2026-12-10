/**
 * Types and mappers for CoinGecko's on-chain (GeckoTerminal) JSON:API responses.
 * Raw responses use string numbers and `solana_<address>` relationship ids; these
 * helpers turn them into plain numbers and bare addresses.
 */

export interface JsonApiRef {
  id: string;
  type: string;
}

export interface JsonApiResource<A> {
  id: string;
  type: string;
  attributes: A;
  relationships?: Record<string, { data: JsonApiRef | JsonApiRef[] | null } | undefined>;
}

export interface RawTokenAttributes {
  address: string;
  name: string;
  symbol: string;
  decimals?: number | null;
  image_url: string | null;
  coingecko_coin_id?: string | null;
  price_usd: string | null;
  fdv_usd?: string | null;
  market_cap_usd?: string | null;
  total_reserve_in_usd: string | null;
  total_supply?: string | null;
  volume_usd: { h24: string | null } | null;
}

type Windowed<T> = Partial<Record<"m5" | "m15" | "m30" | "h1" | "h6" | "h24", T>>;

export interface RawPoolAttributes {
  address: string;
  name: string;
  pool_created_at: string | null;
  base_token_price_usd: string | null;
  quote_token_price_usd: string | null;
  base_token_price_quote_token?: string | null;
  fdv_usd?: string | null;
  market_cap_usd?: string | null;
  reserve_in_usd: string | null;
  pool_fee_percentage?: string | null;
  locked_liquidity_percentage?: string | null;
  price_change_percentage?: Windowed<string | null> | null;
  transactions?: Windowed<{
    buys: number;
    sells: number;
    buyers: number | null;
    sellers: number | null;
  }> | null;
  volume_usd?: Windowed<string | null> | null;
}

export interface PoolTransactions {
  buys: number;
  sells: number;
  buyers: number | null;
  sellers: number | null;
}

export interface Pool {
  address: string;
  name: string;
  dex: string | null;
  baseTokenAddress: string | null;
  quoteTokenAddress: string | null;
  baseTokenPriceUsd: number | null;
  quoteTokenPriceUsd: number | null;
  reserveUsd: number;
  /** Swap fee in percent when CoinGecko reports it. */
  feePct: number | null;
  volume24hUsd: number | null;
  volume1hUsd: number | null;
  priceChange24hPct: number | null;
  priceChange1hPct: number | null;
  transactions24h: PoolTransactions | null;
  transactions1h: PoolTransactions | null;
  lockedLiquidityPct: number | null;
  createdAt: string | null;
}

export interface TokenMarket {
  address: string;
  name: string;
  symbol: string;
  decimals: number | null;
  imageUrl: string | null;
  coingeckoCoinId: string | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  totalSupply: number | null;
  /** Top pools CoinGecko lists for the token, deepest first. */
  pools: Pool[];
}

export function toNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** `solana_DezX...` -> `DezX...`. */
export function stripNetwork(id: string): string {
  const i = id.indexOf("_");
  return i === -1 ? id : id.slice(i + 1);
}

function relId(resource: JsonApiResource<unknown>, name: string): string | null {
  const data = resource.relationships?.[name]?.data;
  if (!data || Array.isArray(data)) return null;
  return stripNetwork(data.id);
}

export function relIds(resource: JsonApiResource<unknown>, name: string): string[] {
  const data = resource.relationships?.[name]?.data;
  if (!data) return [];
  return (Array.isArray(data) ? data : [data]).map((r) => stripNetwork(r.id));
}

function txs(value: PoolTransactions | undefined): PoolTransactions | null {
  return value
    ? {
        buys: value.buys,
        sells: value.sells,
        buyers: value.buyers ?? null,
        sellers: value.sellers ?? null,
      }
    : null;
}

export function mapPool(resource: JsonApiResource<RawPoolAttributes>): Pool {
  const a = resource.attributes;
  return {
    address: a.address,
    name: a.name,
    dex: relId(resource, "dex"),
    baseTokenAddress: relId(resource, "base_token"),
    quoteTokenAddress: relId(resource, "quote_token"),
    baseTokenPriceUsd: toNumber(a.base_token_price_usd),
    quoteTokenPriceUsd: toNumber(a.quote_token_price_usd),
    reserveUsd: toNumber(a.reserve_in_usd) ?? 0,
    feePct: toNumber(a.pool_fee_percentage),
    volume24hUsd: toNumber(a.volume_usd?.h24),
    volume1hUsd: toNumber(a.volume_usd?.h1),
    priceChange24hPct: toNumber(a.price_change_percentage?.h24),
    priceChange1hPct: toNumber(a.price_change_percentage?.h1),
    transactions24h: txs(a.transactions?.h24),
    transactions1h: txs(a.transactions?.h1),
    lockedLiquidityPct: toNumber(a.locked_liquidity_percentage),
    createdAt: a.pool_created_at,
  };
}

export function mapToken(
  resource: JsonApiResource<RawTokenAttributes>,
  pools: Pool[],
): TokenMarket {
  const a = resource.attributes;
  return {
    address: a.address,
    name: a.name,
    symbol: a.symbol,
    decimals: a.decimals ?? null,
    imageUrl: a.image_url && a.image_url !== "missing.png" ? a.image_url : null,
    coingeckoCoinId: a.coingecko_coin_id ?? null,
    priceUsd: toNumber(a.price_usd),
    fdvUsd: toNumber(a.fdv_usd),
    marketCapUsd: toNumber(a.market_cap_usd),
    liquidityUsd: toNumber(a.total_reserve_in_usd),
    volume24hUsd: toNumber(a.volume_usd?.h24),
    totalSupply: toNumber(a.total_supply),
    pools: [...pools].sort((x, y) => y.reserveUsd - x.reserveUsd),
  };
}

export interface Trade {
  txHash: string;
  kind: "buy" | "sell";
  fromAddress: string;
  volumeUsd: number;
  blockTimestamp: string;
  /** Amount of the pool's base token in the trade. */
  baseTokenAmount: number | null;
  priceUsd: number | null;
}

export interface RawTradeAttributes {
  block_number: number;
  tx_hash: string;
  tx_from_address: string;
  from_token_amount: string;
  to_token_amount: string;
  price_from_in_usd: string | null;
  price_to_in_usd: string | null;
  block_timestamp: string;
  kind: "buy" | "sell";
  volume_in_usd: string;
  from_token_address: string;
  to_token_address: string;
}

export function mapTrade(
  resource: JsonApiResource<RawTradeAttributes>,
  baseTokenAddress: string | null,
): Trade {
  const a = resource.attributes;
  const sold = a.kind === "sell";
  // On a sell the trader gives the base token; on a buy they receive it.
  const baseAmount = sold ? a.from_token_amount : a.to_token_amount;
  const basePrice = sold ? a.price_from_in_usd : a.price_to_in_usd;
  const isBase =
    baseTokenAddress === null ||
    (sold ? a.from_token_address : a.to_token_address).toLowerCase() ===
      baseTokenAddress.toLowerCase();
  return {
    txHash: a.tx_hash,
    kind: a.kind,
    fromAddress: a.tx_from_address,
    volumeUsd: toNumber(a.volume_in_usd) ?? 0,
    blockTimestamp: a.block_timestamp,
    baseTokenAmount: isBase ? toNumber(baseAmount) : null,
    priceUsd: isBase ? toNumber(basePrice) : null,
  };
}

/** One OHLCV candle: [unix seconds, open, high, low, close, volume USD]. */
export type Candle = [number, number, number, number, number, number];

export interface HolderBucket {
  /** CoinGecko's bucket key, e.g. "top_10", "11_20", "rest". Buckets vary by chain. */
  key: string;
  label: string;
  pct: number;
}

export interface TokenInfo {
  address: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  coingeckoCoinId: string | null;
  websites: string[];
  description: string | null;
  gtScore: number | null;
  gtVerified: boolean | null;
  /** True when a mint authority can still create new tokens; null when CoinGecko does not say. */
  mintable: boolean | null;
  /** True when a freeze authority can still freeze holders' accounts; null when unknown. */
  freezable: boolean | null;
  holdersCount: number | null;
  holdersDistribution: HolderBucket[];
  isHoneypot: boolean | null;
  categories: string[];
}

export interface RawTokenInfoAttributes {
  address: string;
  name: string;
  symbol: string;
  image_url: string | null;
  image?: { large?: string | null; small?: string | null } | null;
  coingecko_coin_id: string | null;
  websites: string[] | null;
  description: string | null;
  gt_score: number | null;
  gt_verified?: boolean | null;
  categories?: string[] | null;
  mint_authority?: string | null;
  freeze_authority?: string | null;
  is_honeypot?: boolean | string | null;
  holders?: {
    count: number | null;
    distribution_percentage?: Record<string, string | null> | null;
  } | null;
}

export function mapTokenInfo(resource: JsonApiResource<RawTokenInfoAttributes>): TokenInfo {
  const a = resource.attributes;
  const image =
    a.image_url && a.image_url !== "missing.png" ? a.image_url : (a.image?.large ?? null);
  return {
    address: a.address,
    name: a.name,
    symbol: a.symbol,
    imageUrl: image && image !== "missing.png" ? image : null,
    coingeckoCoinId: a.coingecko_coin_id,
    websites: a.websites ?? [],
    description: a.description || null,
    gtScore: a.gt_score ?? null,
    gtVerified: a.gt_verified ?? null,
    mintable: authorityStatus(a.mint_authority),
    freezable: authorityStatus(a.freeze_authority),
    holdersCount: a.holders?.count ?? null,
    holdersDistribution: Object.entries(a.holders?.distribution_percentage ?? {})
      .map(([key, value]) => ({ key, label: bucketLabel(key), pct: toNumber(value) }))
      .filter((b): b is HolderBucket => b.pct !== null),
    isHoneypot:
      typeof a.is_honeypot === "boolean"
        ? a.is_honeypot
        : a.is_honeypot === "yes"
          ? true
          : a.is_honeypot === "no"
            ? false
            : null,
    categories: a.categories ?? [],
  };
}

/** CoinGecko reports authorities as a status ("no" when renounced) or, on some tokens, an address. */
function authorityStatus(value: string | null | undefined): boolean | null {
  if (value === null || value === undefined || value === "" || value === "unknown") return null;
  return value !== "no";
}

function bucketLabel(key: string): string {
  if (key === "rest") return "Everyone else";
  const top = /^top_(\d+)$/.exec(key);
  if (top) return `Top ${top[1]}`;
  const range = /^(\d+)_(\d+)$/.exec(key);
  if (range) return `Holders ${range[1]}–${range[2]}`;
  return key;
}

export interface TopHolder {
  rank: number;
  address: string;
  amount: number | null;
  percentage: number | null;
  valueUsd: number | null;
}

export interface TopTrader {
  address: string;
  realizedPnlUsd: number | null;
  unrealizedPnlUsd: number | null;
  tokenBalance: number | null;
  averageBuyPriceUsd: number | null;
  averageSellPriceUsd: number | null;
  totalBuyCount: number | null;
  totalSellCount: number | null;
  totalBuyUsd: number | null;
  totalSellUsd: number | null;
}

export interface CoinSearchResult {
  id: string;
  name: string;
  symbol: string;
  marketCapRank: number | null;
  thumb: string | null;
}

export interface Coin {
  id: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  /** Mint address on Solana, when CoinGecko lists one. */
  solanaAddress: string | null;
  marketCapRank: number | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  athUsd: number | null;
  athChangePct: number | null;
  categories: string[];
  homepage: string | null;
}
