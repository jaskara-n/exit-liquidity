const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const usdCompact = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});

/** Prices of long-tail tokens can be tiny, so keep significant digits instead of cents. */
export function formatPrice(value: number | null): string {
  if (value === null) return "—";
  if (value >= 1) return usd.format(value);
  return `$${value.toPrecision(4)}`;
}

export function formatUsdCompact(value: number | null): string {
  return value === null ? "—" : usdCompact.format(value);
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}
