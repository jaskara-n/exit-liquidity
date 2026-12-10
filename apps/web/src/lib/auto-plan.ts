/**
 * Pure helpers for drafting an auto-mode plan in the browser. The API and the
 * on-chain program check everything again; these only make the form honest.
 */

export const MAX_PARTS = 12;

/** Splits a raw amount into `parts` equal raw amounts; the last part takes the remainder. */
export function splitRaw(totalRaw: string, parts: number): string[] {
  const total = BigInt(totalRaw);
  const n = BigInt(parts);
  const each = total / n;
  return Array.from({ length: parts }, (_, i) =>
    (i === parts - 1 ? total - each * (n - 1n) : each).toString(),
  );
}

/**
 * "0,0012" or " .5 " -> "0.0012" / "0.5": a positive decimal string, USDC per whole
 * token. A single comma counts as the decimal mark. Null when invalid or zero.
 */
export function parsePrice(input: string): string | null {
  let value = input.trim().replace(/\s/g, "");
  if (value.includes(",")) {
    if (value.includes(".") || value.split(",").length > 2) return null;
    value = value.replace(",", ".");
  }
  if (!/^\d*\.?\d*$/.test(value) || value === "" || value === ".") return null;
  const [rawWhole = "", rawFraction = ""] = value.split(".");
  if (rawFraction.length > 18) return null;
  const whole = rawWhole.replace(/^0+/, "") || "0";
  const fraction = rawFraction.replace(/0+$/, "");
  if (whole === "0" && fraction === "") return null;
  return fraction ? `${whole}.${fraction}` : whole;
}

/**
 * The least raw USDC a part must return: `amountRaw` tokens at `lowestPrice` USDC per
 * whole token, rounded up (the same rule the API uses, so the floor is never undercut).
 */
export function minOutRaw(
  amountRaw: string,
  inputDecimals: number,
  lowestPrice: string,
  outputDecimals: number,
): string {
  const [whole = "0", fraction = ""] = lowestPrice.split(".");
  const priceScale = 10n ** BigInt(fraction.length);
  const price = BigInt(whole) * priceScale + BigInt(fraction || "0");
  const numerator = BigInt(amountRaw) * price * 10n ** BigInt(outputDecimals);
  const denominator = priceScale * 10n ** BigInt(inputDecimals);
  return ((numerator + denominator - 1n) / denominator).toString();
}

/** Due times (ms) for each part: the first at `firstMs`, then every `spacingHours`. */
export function dueTimes(firstMs: number, spacingHours: number, parts: number): number[] {
  return Array.from({ length: parts }, (_, i) => firstMs + i * spacingHours * 3_600_000);
}

/** Positive hours like "4" or "1.5"; null otherwise. */
export function parseHours(input: string): number | null {
  const value = Number(input.trim().replace(",", "."));
  return input.trim() !== "" && Number.isFinite(value) && value > 0 ? value : null;
}

/** A Date as the value of an `<input type="datetime-local">`, in the browser's time zone. */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function lamportsToSol(lamports: number): string {
  return (lamports / 1_000_000_000).toFixed(6);
}
