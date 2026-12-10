"use client";

import Link from "next/link";

import { api, type RealValue, type ValuedHolding } from "@/lib/api";
import { formatAmount, formatPct, formatUsd } from "@/lib/format";

import { Attribution, Card, ErrorNote, Skeleton, TokenIcon } from "./ui";
import { useApi } from "./use-api";

/** Shown value vs "if you sold now" for a wallet. `linkToExit` adds the per-token exit options link. */
export function RealValueView({ address, linkToExit }: { address: string; linkToExit: boolean }) {
  const state = useApi(`real-value:${address}`, () => api.realValue(address), 60_000);

  if (state.error && !state.data) return <ErrorNote message={state.error} onRetry={state.reload} />;
  if (!state.data) {
    return (
      <Card>
        <Skeleton lines={5} />
      </Card>
    );
  }
  return <RealValueBody value={state.data} linkToExit={linkToExit} refreshing={state.loading} />;
}

export function RealValueBody({
  value,
  linkToExit,
  refreshing = false,
}: {
  value: RealValue;
  linkToExit: boolean;
  refreshing?: boolean;
}) {
  const { totals } = value;
  return (
    <>
      <Card className="hero">
        <div className="hero-label">If you sold everything now</div>
        <div className="hero-value">{formatUsd(totals.ifSoldNowUsd)}</div>
        <div className="hero-compare">
          <span>
            Wallets show <strong>{formatUsd(totals.shownValueUsd)}</strong>
          </span>
          {totals.gapUsd > 0.005 && (
            <span className="pill pill-bad">
              −{formatUsd(totals.gapUsd)} ({formatPct(totals.gapPct)})
            </span>
          )}
        </div>
        <p className="hero-note">
          Calculated from each token&apos;s CoinGecko pool liquidity: the price drop your own sale
          would cause.
          {refreshing && <span className="refreshing"> Updating…</span>}
        </p>
      </Card>

      <Card className="list-card">
        <div className="list-head">
          <span>Token</span>
          <span className="right">Shown → if sold now</span>
        </div>
        {value.holdings.length === 0 && (
          <p className="muted pad">No tokens CoinGecko tracks in this wallet.</p>
        )}
        <ul className="holdings">
          {value.holdings.map((h) => (
            <HoldingRow key={h.mint} holding={h} linkToExit={linkToExit} />
          ))}
        </ul>
        {value.untrackedCount > 0 && (
          <div className="untracked">
            {value.untrackedCount} {value.untrackedCount === 1 ? "token" : "tokens"} not tracked by
            CoinGecko
          </div>
        )}
        {value.notCheckedCount > 0 && (
          <div className="untracked">
            {value.notCheckedCount} more {value.notCheckedCount === 1 ? "token" : "tokens"} not
            checked (wallet has over 300)
          </div>
        )}
      </Card>
      <Attribution />
    </>
  );
}

function HoldingRow({ holding: h, linkToExit }: { holding: ValuedHolding; linkToExit: boolean }) {
  const severity = h.gapPct >= 0.2 ? "bad" : h.gapPct >= 0.05 ? "warn" : "ok";
  const body = (
    <>
      <TokenIcon src={h.imageUrl} symbol={h.symbol} />
      <div className="holding-main">
        <div className="holding-symbol">{h.symbol}</div>
        <div className="holding-amount">{formatAmount(h.amount)}</div>
      </div>
      <div className="holding-values">
        <div className="holding-shown">{formatUsd(h.shownValueUsd)}</div>
        <div className="holding-real">{formatUsd(h.ifSoldNowUsd)}</div>
        {h.noLiquidity ? (
          <div className="pill pill-bad">no pool liquidity</div>
        ) : (
          h.gapUsd >= 0.01 && <div className={`pill pill-${severity}`}>−{formatPct(h.gapPct)}</div>
        )}
      </div>
      {linkToExit && (
        <span className="chevron" aria-hidden>
          ›
        </span>
      )}
    </>
  );
  return (
    <li>
      {linkToExit ? (
        <Link
          className="holding"
          href={`/exit/${h.mint}`}
          aria-label={`Exit options for ${h.symbol}`}
        >
          {body}
        </Link>
      ) : (
        <div className="holding">{body}</div>
      )}
    </li>
  );
}
