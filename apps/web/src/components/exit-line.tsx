"use client";

import { api, type ExitLine } from "@/lib/api";
import { formatAmount, formatUsd, formatUsdCompact } from "@/lib/format";

import { Card, ErrorNote, Skeleton, Stat } from "./ui";
import { useApi } from "./use-api";

/** Where this wallet stands in the queue of holders who could sell before it. */
export function ExitLineCard({ wallet, mint }: { wallet: string; mint: string }) {
  const state = useApi(`exit-line:${wallet}:${mint}`, () => api.exitLine(wallet, mint), 120_000);

  if (state.error && !state.data) return <ErrorNote message={state.error} onRetry={state.reload} />;
  if (!state.data) {
    return (
      <Card>
        <Skeleton lines={4} />
      </Card>
    );
  }
  const line = state.data;
  return (
    <Card className="exit-line">
      <h2>Exit line</h2>
      {!line.available ? (
        <p className="muted">{line.reason ?? "The exit line is unavailable."}</p>
      ) : (
        <>
          <div className="line-rank">{rankText(line)}</div>
          <div className="stats-grid">
            <Stat
              label={line.rank === null ? "Wallets ahead (at least)" : "Holders ahead"}
              value={line.aheadCount.toLocaleString("en-US")}
            />
            <Stat label="Their tokens" value={formatAmount(line.aheadAmount)} />
            <Stat label="Their value" value={formatUsdCompact(line.aheadValueUsd)} />
            <Stat label="Your value" value={formatUsd(line.yourValueUsd)} />
            <Stat label="Pool liquidity" value={formatUsdCompact(line.poolLiquidityUsd)} />
          </div>
          {line.ifAheadSellFirst && (
            <div className="line-after">
              <div className="label">If everyone ahead of you sold first</div>
              <div className="line-after-value">
                You would receive {formatUsd(line.ifAheadSellFirst.yourReceiveUsd)}
              </div>
              <div className="muted small">
                Pool liquidity left after they sell:{" "}
                {formatUsdCompact(line.ifAheadSellFirst.poolLeftUsd)}
              </div>
            </div>
          )}
        </>
      )}
      {line.distribution.length > 0 && (
        <>
          <h3 className="alert-sub">Holder distribution</h3>
          <ul className="distribution">
            {line.distribution.map((b) => (
              <li key={b.label}>
                <span className="dist-label">{b.label}</span>
                <span className="dist-bar" aria-hidden>
                  <span style={{ width: `${Math.min(100, Math.max(0, b.percent))}%` }} />
                </span>
                <span className="dist-pct">{b.percent.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </>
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
