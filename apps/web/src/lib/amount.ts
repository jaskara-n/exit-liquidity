/**
 * "12.5" with 6 decimals -> "12500000". Exact string math: no floating point.
 * A single comma with no dot is read as the decimal mark ("1,5" = 1.5), since phones
 * in many locales show a comma key; anything else with commas is rejected rather than
 * guessed. Null when invalid.
 */
export function toRawAmount(input: string, decimals: number): string | null {
  let value = input.trim().replace(/\s/g, "");
  if (value.includes(",")) {
    if (value.includes(".") || value.split(",").length > 2) return null;
    value = value.replace(",", ".");
  }
  if (!/^\d*\.?\d*$/.test(value) || value === "" || value === ".") return null;
  const [whole = "", fraction = ""] = value.split(".");
  if (fraction.length > decimals) return null;
  const raw = `${whole}${fraction.padEnd(decimals, "0")}`.replace(/^0+/, "");
  return raw === "" ? null : raw;
}

/** "12500000" with 6 decimals -> "12.5". */
export function fromRawAmount(raw: string, decimals: number): string {
  if (decimals === 0) return raw;
  const padded = raw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

/** Raw amount for a share (0–1] of a raw balance, rounded down. */
export function shareOfRaw(raw: string, share: number): string {
  const ppm = BigInt(Math.round(Math.min(1, Math.max(0, share)) * 1_000_000));
  return ((BigInt(raw) * ppm) / 1_000_000n).toString();
}
