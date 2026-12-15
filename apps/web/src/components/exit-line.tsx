"use client";

import { api, type ExitLine } from "@/lib/api";
import { formatAmount, formatUsd, formatUsdCompact } from "@/lib/format";

import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Skeleton } from "./ui/misc";
import { useApi } from "./use-api";

/** Where this wallet stands in the queue of holders who could sell before it. */
export function ExitLineCard({ wallet, mint }: { wallet: string; mint: string }) {
  const state = useApi(`exit-line:${wallet}:${mint}`, () => api.exitLine(wallet, mint), 120_000);

  if (state.error && !state.data) {
    return (
      <Card className="grid gap-3 p-5">
        <p className="m-0 text-sm text-bad" role="alert">
          {state.error}
        </p>
        <Button variant="secondary" onClick={state.reload}>
          Try again
        </Button>
      </Card>
    );
  }
  if (!state.data) return <Skeleton className="h-[260px] rounded-lg" aria-label="Loading" />;

  const line = state.data;
  const stats: [string, string][] = line.available
    ? [
        [
          line.rank === null ? "Wallets ahead (at least)" : "Holders ahead",
          line.aheadCount.toLocaleString("en-US"),
        ],
        ["Their tokens", formatAmount(line.aheadAmount)],
        ["Their value", formatUsdCompact(line.aheadValueUsd)],
        ["Your value", formatUsd(line.yourValueUsd)],
        ["Pool liquidity", formatUsdCompact(line.poolLiquidityUsd)],
      ]
    : [];

  return (
    <Card className="grid gap-4 p-5">
      <h2 className="m-0 text-[15px] font-semibold">Exit line</h2>
      {!line.available ? (
        <p className="m-0 text-[13px] text-muted-foreground">
          {line.reason ?? "The exit line is unavailable."}
        </p>
      ) : (
        <>
          <div className="text-xl font-semibold tracking-tight">{rankText(line)}</div>
          <dl className="m-0 grid grid-cols-3 gap-3">
            {stats.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-[11px] text-muted-foreground">{label}</dt>
                <dd className="m-0 truncate text-[15px] font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          {line.ifAheadSellFirst && (
            <div className="grid gap-1 rounded-md border border-bad/25 bg-bad/8 px-4 py-3">
              <div className="text-[12px] font-medium text-muted-foreground">
                If everyone ahead of you sold first
              </div>
              <div className="text-[17px] font-semibold text-bad">
                You would receive {formatUsd(line.ifAheadSellFirst.yourReceiveUsd)}
              </div>
              <div className="text-[12px] text-muted-foreground">
                Pool liquidity left after they sell:{" "}
                {formatUsdCompact(line.ifAheadSellFirst.poolLeftUsd)}
              </div>
            </div>
          )}
        </>
      )}
      {line.distribution.length > 0 && (
        <div className="grid gap-2">
          <h3 className="m-0 text-[13px] font-medium text-muted-foreground">Holder distribution</h3>
          <ul className="m-0 grid list-none gap-1.5 p-0">
            {line.distribution.map((b) => (
              <li key={b.label} className="grid grid-cols-[6rem_1fr_3.5rem] items-center gap-3">
                <span className="truncate text-[12px] text-muted-foreground">{b.label}</span>
                <span className="h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${Math.min(100, Math.max(0, b.percent))}%` }}
                  />
                </span>
                <span className="text-right text-[12px] font-medium">{b.percent.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function rankText(line: ExitLine): string {
  if (line.rank === null) {
    const n = line.holdersChecked.toLocaleString("en-US");
    return `Not in the top ${n}; at least ${n} wallets are ahead of you`;
  }
  return `You are #${line.rank.toLocaleString("en-US")} in line`;
}
