"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { api, type Backtest, type BacktestDump, type WorstExitToken } from "@/lib/api";
import { formatPct, formatPrice, formatUsd, formatUsdCompact, shortAddress } from "@/lib/format";
import {
  dumpCard,
  exitSummary,
  formatChangePct,
  formatLoss,
  isBase58Address,
  walletCard,
} from "@/lib/share-card";

import { PnlCard, RiskCard } from "./holding-insights";
import { RealValueBody } from "./real-value";
import { ReportBody } from "./report-card";
import { ShareCard } from "./share-card";
import { Attribution, Card, ErrorNote, Skeleton, TokenIcon } from "./ui";
import { useApi } from "./use-api";

/* ---------------- /explore ---------------- */

function AddressForm({
  label,
  placeholder,
  button,
  basePath,
}: {
  label: string;
  placeholder: string;
  button: string;
  basePath: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    const v = value.trim();
    if (!isBase58Address(v)) return setInvalid(true);
    router.push(`${basePath}/${v}`);
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <input
          className="input"
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
          }}
          spellCheck={false}
          autoComplete="off"
          aria-label={label}
          aria-invalid={invalid}
        />
        <button className="button" disabled={!value.trim()}>
          {button}
        </button>
      </div>
      {invalid && (
        <p className="error small" role="alert">
          That doesn&apos;t look like a Solana address (32–44 base58 characters).
        </p>
      )}
    </form>
  );
}

export function ExploreScreen() {
  return (
    <>
      <Card>
        <h2>Look up a wallet</h2>
        <p className="muted small">Any public wallet&apos;s shown value vs if sold now.</p>
        <AddressForm
          label="Wallet address"
          placeholder="Wallet address"
          button="Look up"
          basePath="/explore"
        />
      </Card>
      <Card>
        <h2>Backtest a token</h2>
        <p className="muted small">
          Replay the token&apos;s past dumps against a few ways of selling.
        </p>
        <AddressForm
          label="Token mint address"
          placeholder="Token mint address"
          button="Backtest"
          basePath="/explore/backtest"
        />
      </Card>
      <WorstExitsList />
      <Attribution />
    </>
  );
}

function WorstExitsList() {
  const state = useApi("worst-exits", () => api.worstExits(), 300_000);
  return (
    <>
      <div className="section-title">
        <h2>Worst exits right now</h2>
      </div>
      {state.error && !state.data ? (
        <ErrorNote message={state.error} onRetry={state.reload} />
      ) : !state.data ? (
        <Card>
          <Skeleton lines={6} />
        </Card>
      ) : (
        <Card className="list-card">
          {state.data.tokens.length === 0 && (
            <p className="muted pad">No tokens to show right now.</p>
          )}
          <ul className="holdings">
            {state.data.tokens.map((t) => (
              <WorstExitRow key={t.mint} token={t} />
            ))}
          </ul>
          <p className="muted small pad">
            Estimated from each token&apos;s pool liquidity. Updated{" "}
            {new Date(state.data.generatedAt).toLocaleTimeString()}.
          </p>
        </Card>
      )}
    </>
  );
}

function WorstExitRow({ token: t }: { token: WorstExitToken }) {
  return (
    <li className="worst-exit">
      <TokenIcon src={t.imageUrl} symbol={t.symbol} />
      <div className="holding-main">
        <div className="holding-symbol">
          {t.symbol} <span className="faint">{t.name}</span>
        </div>
        <div className="faint small">
          Liquidity {formatUsdCompact(t.liquidityUsd)} · {t.poolCount}{" "}
          {t.poolCount === 1 ? "pool" : "pools"} · 24h {formatChangePct(t.priceChange24hPct)}
        </div>
        <ul className="exit-lines">
          {t.exits.map((e) => (
            <li key={e.sizeUsd} className={e.lossPct >= 0.2 ? "tone-bad" : ""}>
              {exitSummary(e)}
            </li>
          ))}
        </ul>
      </div>
      <Link className="button secondary" href={`/explore/backtest/${t.mint}`}>
        Backtest
      </Link>
    </li>
  );
}

/* ---------------- /explore/[address] ---------------- */

export function WalletExplore({ address }: { address: string }) {
  const value = useApi(`explore-value:${address}`, () => api.realValue(address), 60_000);
  const insights = useApi(`explore-insights:${address}`, () => api.insights(address), 120_000);
  const report = useApi(`explore-report:${address}`, () => api.reportCard(address));

  return (
    <>
      <div className="page-head">
        <h1>Wallet</h1>
        <p className="muted mono small wrap-anywhere">{address}</p>
        <p className="muted small">Read-only view of a public wallet.</p>
      </div>

      {value.error && !value.data ? (
        <ErrorNote message={value.error} onRetry={value.reload} />
      ) : !value.data ? (
        <Card>
          <Skeleton lines={5} />
        </Card>
      ) : (
        <>
          <RealValueBody value={value.data} linkToExit={false} refreshing={value.loading} />
          <ShareCard build={(url) => walletCard(address, value.data!, report.data, url)} />
        </>
      )}

      <div className="section-title">
        <h2>Insights</h2>
      </div>
      {insights.error && !insights.data ? (
        <ErrorNote message={insights.error} onRetry={insights.reload} />
      ) : !insights.data ? (
        <Card>
          <Skeleton lines={5} />
        </Card>
      ) : (
        <>
          <RiskCard risk={insights.data.risk} />
          <PnlCard pnl={insights.data.pnl} />
        </>
      )}

      <div className="section-title">
        <h2>Report card</h2>
      </div>
      {report.error && !report.data ? (
        <ErrorNote message={report.error} onRetry={report.reload} />
      ) : !report.data ? (
        <Card>
          <Skeleton lines={6} />
        </Card>
      ) : (
        <ReportBody report={report.data} />
      )}
      <Attribution />
    </>
  );
}

/* ---------------- /explore/backtest/[mint] ---------------- */

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export function BacktestScreen({ mint }: { mint: string }) {
  const state = useApi(`backtest:${mint}`, () => api.backtest(mint, 30));

  if (state.error && !state.data) return <ErrorNote message={state.error} onRetry={state.reload} />;
  if (!state.data) {
    return (
      <Card>
        <Skeleton lines={6} />
      </Card>
    );
  }
  return <BacktestBody backtest={state.data} />;
}

function BacktestBody({ backtest: b }: { backtest: Backtest }) {
  return (
    <>
      <div className="page-head">
        <h1>{b.symbol ? `${b.symbol} backtest` : "Backtest"}</h1>
        <p className="muted mono small wrap-anywhere">{b.mint}</p>
        {b.pool && (
          <p className="muted small">
            Pool {b.pool.name} ({shortAddress(b.pool.address)})
          </p>
        )}
      </div>
      <Card>
        <p className="muted small">{b.note}</p>
        {b.from && b.to && (
          <p className="muted small">
            {formatWhen(b.from)} to {formatWhen(b.to)} · position {formatUsd(b.positionUsd)}
          </p>
        )}
      </Card>
      {!b.available ? (
        <Card>
          <h2>Backtest unavailable</h2>
          <p className="muted">{b.reason ?? "No backtest could be built for this token."}</p>
        </Card>
      ) : b.dumps.length === 0 ? (
        <Card>
          <p className="muted">No dumps found in this period.</p>
        </Card>
      ) : (
        b.dumps.map((d) => <DumpCard key={d.start} dump={d} backtest={b} />)
      )}
      <Attribution />
    </>
  );
}

function DumpCard({ dump: d, backtest: b }: { dump: BacktestDump; backtest: Backtest }) {
  return (
    <Card className="insight">
      <div className="row">
        <h2>Dump of {formatPct(d.dropPct)}</h2>
        <span className="pill pill-bad">−{formatPct(d.dropPct)}</span>
      </div>
      <p className="muted small">
        Peak {formatPrice(d.peakPrice)} at {formatWhen(d.peakAt)} → trough{" "}
        {formatPrice(d.troughPrice)} at {formatWhen(d.troughAt)}
      </p>
      <div className="table-wrap">
        <table className="pnl-table">
          <thead>
            <tr>
              <th>Strategy</th>
              <th>Returns</th>
              <th>Loss</th>
              <th>Sold at</th>
            </tr>
          </thead>
          <tbody>
            {d.strategies.map((s) => (
              <tr key={s.key}>
                <td>{s.label}</td>
                <td>{formatUsd(s.returnsUsd)}</td>
                <td className={s.lossPct > 0 ? "tone-bad" : s.lossPct < 0 ? "tone-good" : ""}>
                  {formatLoss(s.lossPct)}
                </td>
                <td className="sold-at">
                  {s.soldAt.length === 0 ? "—" : s.soldAt.map(formatWhen).join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShareCard build={(url) => dumpCard(b.symbol, b.mint, d, b.positionUsd, url)} />
    </Card>
  );
}
