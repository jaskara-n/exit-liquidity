import type { CleanupAccount } from "./api.ts";

export const LAMPORTS_PER_SOL = 1_000_000_000;
/** The API accepts 1-100 addresses per prepare call. */
export const PREPARE_BATCH_SIZE = 100;

/**
 * Only empty accounts start selected. Burning tokens is always the user's explicit
 * choice: a token CoinGecko can't price may still be worth something elsewhere.
 */
export function defaultSelected(kind: CleanupAccount["kind"]): boolean {
  return kind === "empty";
}

/** A user's explicit choice wins over the default for the account's kind. */
export function isSelected(
  account: Pick<CleanupAccount, "address" | "kind">,
  overrides: ReadonlyMap<string, boolean>,
): boolean {
  return overrides.get(account.address) ?? defaultSelected(account.kind);
}

export interface SelectionTotals {
  count: number;
  rentLamports: number;
  rentSol: number;
  /** Null when the API gave no SOL price. */
  rentUsd: number | null;
  /** What the selected low-value tokens would return if sold instead of burned. */
  giveUpUsd: number;
  lowValueCount: number;
}

export function selectionTotals(
  accounts: readonly Pick<CleanupAccount, "address" | "kind" | "rentLamports" | "ifSoldNowUsd">[],
  overrides: ReadonlyMap<string, boolean>,
  solPriceUsd: number | null,
): SelectionTotals {
  let count = 0;
  let rentLamports = 0;
  let giveUpUsd = 0;
  let lowValueCount = 0;
  for (const account of accounts) {
    if (!isSelected(account, overrides)) continue;
    count++;
    rentLamports += account.rentLamports;
    if (account.kind === "low_value") {
      lowValueCount++;
      giveUpUsd += account.ifSoldNowUsd ?? 0;
    }
  }
  const rentSol = rentLamports / LAMPORTS_PER_SOL;
  return {
    count,
    rentLamports,
    rentSol,
    rentUsd: solPriceUsd === null ? null : rentSol * solPriceUsd,
    giveUpUsd,
    lowValueCount,
  };
}

/** Splits addresses into groups the prepare endpoint accepts, keeping order. */
export function batch<T>(items: readonly T[], size = PREPARE_BATCH_SIZE): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new RangeError("Batch size must be at least 1");
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
