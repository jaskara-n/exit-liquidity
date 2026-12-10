/**
 * Trading report card: finds the wallet's own sales in its Solana transactions and
 * measures each against CoinGecko's market price at that moment.
 *
 * Slippage cost = market value at the time (amount × CoinGecko price) − what the wallet
 * received, so it includes swap fees and price impact.
 */

export const QUOTE_MINTS = {
  SOL: "So11111111111111111111111111111111111111112",
  USDC: "EPjFWJ5vqoSJ8yWzF6mnaDcEdTMGTnPnPdgasnXWRxdt",
  USDT: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
} as const;
const QUOTES = new Set<string>(Object.values(QUOTE_MINTS));
/** Rent of a token account (165 bytes), returned when the sold-out account is closed. */
const TOKEN_ACCOUNT_RENT_LAMPORTS = 2_039_280;

interface TokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string; decimals: number };
}

/** The parts of a jsonParsed `getTransaction` result this needs. */
export interface ParsedTransaction {
  blockTime: number | null;
  transaction: {
    signatures: string[];
    message: { accountKeys: ({ pubkey: string } | string)[] };
  };
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances?: TokenBalance[] | null;
    postTokenBalances?: TokenBalance[] | null;
  } | null;
}

export interface RawSale {
  signature: string;
  at: Date;
  mint: string;
  /** Whole tokens sold. */
  amount: number;
  received: { symbol: "SOL" | "USDC" | "USDT"; amount: number };
}

const keyOf = (k: { pubkey: string } | string) => (typeof k === "string" ? k : k.pubkey);

/**
 * The sale in a transaction, if it is one: exactly one token left the wallet and SOL,
 * USDC or USDT came in. Transfers, buys and multi-token swaps return null.
 */
export function findSale(tx: ParsedTransaction, wallet: string): RawSale | null {
  const meta = tx.meta;
  if (!meta || meta.err || tx.blockTime === null) return null;
  const keys = tx.transaction.message.accountKeys.map(keyOf);

  // Token balance changes in accounts the wallet owns, per mint (raw units).
  const deltas = new Map<string, { raw: bigint; decimals: number }>();
  const add = (b: TokenBalance, sign: 1n | -1n) => {
    if (b.owner !== wallet) return;
    const d = deltas.get(b.mint) ?? { raw: 0n, decimals: b.uiTokenAmount.decimals };
    d.raw += sign * BigInt(b.uiTokenAmount.amount);
    deltas.set(b.mint, d);
  };
  for (const b of meta.preTokenBalances ?? []) add(b, -1n);
  for (const b of meta.postTokenBalances ?? []) add(b, 1n);

  // Sold-out accounts closed in the same transaction return their rent as SOL.
  const closed = (meta.preTokenBalances ?? []).filter(
    (pre) =>
      pre.owner === wallet &&
      !(meta.postTokenBalances ?? []).some((post) => post.accountIndex === pre.accountIndex),
  ).length;

  const sold = [...deltas].filter(([mint, d]) => d.raw < 0n && !QUOTES.has(mint));
  if (sold.length !== 1) return null;
  const [mint, d] = sold[0]!;
  const others = [...deltas].filter(([m, x]) => m !== mint && !QUOTES.has(m) && x.raw !== 0n);
  if (others.length > 0) return null;

  const usdc = deltas.get(QUOTE_MINTS.USDC);
  const usdt = deltas.get(QUOTE_MINTS.USDT);
  let received: RawSale["received"] | null = null;
  if (usdc && usdc.raw > 0n) received = { symbol: "USDC", amount: Number(usdc.raw) / 1e6 };
  else if (usdt && usdt.raw > 0n) received = { symbol: "USDT", amount: Number(usdt.raw) / 1e6 };
  else {
    const i = keys.indexOf(wallet);
    if (i < 0) return null;
    const fee = i === 0 ? meta.fee : 0;
    const wsol = deltas.get(QUOTE_MINTS.SOL)?.raw ?? 0n;
    const lamports =
      meta.postBalances[i]! -
      meta.preBalances[i]! +
      fee +
      Number(wsol) -
      closed * TOKEN_ACCOUNT_RENT_LAMPORTS;
    if (lamports > 0) received = { symbol: "SOL", amount: lamports / 1e9 };
  }
  if (!received) return null;
  return {
    signature: tx.transaction.signatures[0]!,
    at: new Date(tx.blockTime * 1000),
    mint,
    amount: Number(-d.raw) / 10 ** d.decimals,
    received,
  };
}

export interface PricedSale {
  signature: string;
  at: string;
  mint: string;
  symbol: string;
  amount: number;
  receivedUsd: number;
  receivedSymbol: string;
  marketValueUsd: number;
  slippageUsd: number;
  /** Fraction of the market value lost, 0–1 (negative when the sale beat the price). */
  slippagePct: number;
  priceResolution: "5m" | "1h";
  /** Price change over the hour before the sale, as a fraction; null when unknown. */
  priorHourChange: number | null;
}

/** A sale after the price fell this much in the hour before counts as "after a drop". */
export const DROP_THRESHOLD = -0.1;
/** Sales of one token less than this far apart are one exit done in parts. */
const SAME_EXIT_MS = 24 * 3_600_000;

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function summarizeSales(sales: PricedSale[]) {
  const soldUsd = sales.reduce((s, x) => s + x.marketValueUsd, 0);
  const slippageUsd = sales.reduce((s, x) => s + x.slippageUsd, 0);
  const worst = [...sales].sort((a, b) => b.slippageUsd - a.slippageUsd)[0] ?? null;

  // Exits: a token's sales, split where more than a day passes between them.
  let exits = 0;
  let oneGo = 0;
  const byMint = new Map<string, PricedSale[]>();
  for (const s of sales) byMint.set(s.mint, [...(byMint.get(s.mint) ?? []), s]);
  for (const list of byMint.values()) {
    const times = list.map((s) => new Date(s.at).getTime()).sort((a, b) => a - b);
    let size = 1;
    for (let i = 1; i <= times.length; i++) {
      if (i < times.length && times[i]! - times[i - 1]! < SAME_EXIT_MS) {
        size++;
        continue;
      }
      exits++;
      if (size === 1) oneGo++;
      size = 1;
    }
  }
  const withChange = sales.filter((s) => s.priorHourChange !== null);
  const afterDrop = withChange.filter((s) => s.priorHourChange! <= DROP_THRESHOLD).length;
  const byHourUtc = Array.from({ length: 24 }, () => 0);
  for (const s of sales) byHourUtc[new Date(s.at).getUTCHours()]!++;

  return {
    totals: {
      sales: sales.length,
      soldUsd,
      slippageUsd,
      slippagePct: soldUsd > 0 ? slippageUsd / soldUsd : 0,
      worst: worst
        ? {
            signature: worst.signature,
            symbol: worst.symbol,
            slippageUsd: worst.slippageUsd,
            slippagePct: worst.slippagePct,
          }
        : null,
    },
    habits: {
      inOneGoPct: exits > 0 ? oneGo / exits : 0,
      inPartsPct: exits > 0 ? 1 - oneGo / exits : 0,
      afterDropCount: afterDrop,
      afterDropPct: withChange.length > 0 ? afterDrop / withChange.length : 0,
      medianSaleUsd: median(sales.map((s) => s.marketValueUsd)),
      byHourUtc,
    },
  };
}

/** One OHLCV candle: [unix seconds, open, high, low, close, volume]. */
type Candle = [number, number, number, number, number, number];

/**
 * The market price when the sale happened: the open of the candle containing it (the
 * price before the sale moved it), and the change over the hour before.
 */
export function priceAt(
  candles: Candle[],
  atSeconds: number,
  candleSeconds: number,
): { price: number; priorHourChange: number | null } | null {
  const sorted = [...candles].sort((a, b) => a[0] - b[0]);
  const idx = sorted.findIndex((c) => c[0] <= atSeconds && atSeconds < c[0] + candleSeconds);
  if (idx < 0) return null;
  const price = sorted[idx]![1];
  if (!(price > 0)) return null;
  const hourAgo = sorted.find(
    (c) => c[0] <= atSeconds - 3_600 && atSeconds - 3_600 < c[0] + candleSeconds,
  );
  return {
    price,
    priorHourChange: hourAgo && hourAgo[1] > 0 ? price / hourAgo[1] - 1 : null,
  };
}
