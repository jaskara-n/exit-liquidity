const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const usdCompact = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});
const amountFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const amountCompact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});

/** Prices of long-tail tokens can be tiny, so keep significant digits instead of cents. */
export function formatPrice(value: number | null): string {
  if (value === null) return "—";
  if (value >= 1) return usd.format(value);
  if (value === 0) return "$0";
  return `$${value.toPrecision(4)}`;
}

export function formatUsdCompact(value: number | null): string {
  return value === null ? "—" : usdCompact.format(value);
}

/** Dollars with cents below $100k, compact above. */
export function formatUsd(value: number | null): string {
  if (value === null) return "—";
  if (Math.abs(value) >= 100_000) return usdCompact.format(value);
  if (value !== 0 && Math.abs(value) < 0.01) return value < 0 ? "−<$0.01" : "<$0.01";
  return usd.format(value);
}

export function formatSignedUsd(value: number): string {
  const s = formatUsd(Math.abs(value));
  return value < 0 ? `−${s}` : `+${s}`;
}

export function formatAmount(value: number): string {
  return Math.abs(value) >= 1_000_000 ? amountCompact.format(value) : amountFmt.format(value);
}

export function formatPct(fraction: number, digits = 1): string {
  return `${(fraction * 100).toFixed(digits)}%`;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function formatDuration(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round(hours / 24)} days`;
}
