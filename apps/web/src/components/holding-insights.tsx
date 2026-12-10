"use client";

import Link from "next/link";

import { api, ApiError, type Pnl, type Risk, type ValueHistory } from "@/lib/api";
import { scaleSeries } from "@/lib/chart";
import { formatSignedUsd, formatUsd } from "@/lib/format";

import { SignInGate } from "./sign-in-gate";
import { Attribution, Card, ErrorNote, Skeleton } from "./ui";
import { useApi } from "./use-api";
import { useWalletSession } from "./use-wallet-session";

/** Risk, profit/loss and value history for the connected wallet. Shown below the holdings. */
export function HoldingInsights({ address }: { address: string }) {
  const state = useApi(`insights:${address}`, () => api.insights(address), 120_000);
  return (
    <>
      <div className="section-title">
        <h2>While you hold</h2>
      </div>
      {state.error && !state.data ? (
        <ErrorNote message={state.error} onRetry={state.reload} />
      ) : !state.data ? (
        <Card>
          <Skeleton lines={5} />
        </Card>
      ) : (
        <>
          <RiskCard risk={state.data.risk} />
          <PnlCard pnl={state.data.pnl} />
        </>
      )}
      <ValueHistoryCard address={address} />
      <Attribution />
    </>
  );
}

/* ---------------- Risk ---------------- */

export function RiskCard({ risk }: { risk: Risk }) {
  return (
    <Card className="insight">
      <div className="row">
        <h2>Wallet risk score</h2>
        <span className={`pill risk-${risk.level}`}>{risk.level}</span>
      </div>
      <div className="risk-score">
        <span className="risk-number">{Math.round(risk.score)}</span>
        <span className="muted"> / 100 · higher is riskier</span>
      </div>
      <div
        className="meter"
        role="meter"
        aria-label="Wallet risk score"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(risk.score)}
      >
        <span
          className={`meter-fill risk-bg-${risk.level}`}
          style={{ width: `${clamp(risk.score)}%` }}
        />
      </div>

      {risk.factors.length > 0 && (
        <ul className="factors">
          {risk.factors.map((f) => (
            <li key={f.key}>
              <div className="row">
                <span className="factor-label">{f.label}</span>
                <span className="muted small">
                  {Math.round(f.value)} / 100 · weight {f.weightPct}%
                </span>
              </div>
              <div className="meter meter-thin" aria-hidden>
                <span
                  className="meter-fill risk-bg-neutral"
                  style={{ width: `${clamp(f.value)}%` }}
                />
              </div>
              <div className="muted small">{f.detail}</div>
            </li>
          ))}
        </ul>
      )}

      {risk.tokens.length > 0 && (
        <>
          <h3 className="alert-sub">Riskiest tokens</h3>
          <ul className="risky">
            {risk.tokens.map((t) => (
              <li key={t.mint}>
                <Link href={`/exit/${t.mint}`} className="risky-link">
                  <div className="row">
                    <strong>{t.symbol}</strong>
                    <span className="muted small">
                      score {Math.round(t.score)} · {formatUsd(t.valueUsd)}
                    </span>
                  </div>
                  {t.reasons.length > 0 && (
                    <ul className="reasons">
                      {t.reasons.map((r) => (
                        <li key={r} className="muted small">
                          {r}
                        </li>
                      ))}
                    </ul>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));

/* ---------------- Profit / loss ---------------- */

function signedTone(v: number | null): "good" | "bad" | "muted" {
  return v === null || v === 0 ? "muted" : v > 0 ? "good" : "bad";
}

export function PnlCard({ pnl }: { pnl: Pnl }) {
  return (
    <Card className="insight">
      <h2>Real profit / loss</h2>
      {!pnl.available ? (
        <p className="muted">{pnl.reason ?? "Profit and loss is unavailable."}</p>
      ) : (
        <>
          <div className="pnl-summary">
            <PnlStat label="Realized" value={pnl.realizedUsd} />
            <PnlStat label="Unrealized, as shown" value={pnl.shownUnrealizedUsd} />
            <PnlStat label="Unrealized, real" value={pnl.realUnrealizedUsd} />
          </div>
          {pnl.tokens.length > 0 && (
            <div className="table-wrap">
              <table className="pnl-table">
                <thead>
                  <tr>
                    <th>Token</th>
                    <th>Cost</th>
                    <th>Shown P/L</th>
                    <th>Real P/L</th>
                    <th>Realized</th>
                  </tr>
                </thead>
                <tbody>
                  {pnl.tokens.map((t) => (
                    <tr key={t.mint}>
                      <td>{t.symbol}</td>
                      <td>{formatUsd(t.costBasisUsd)}</td>
                      <td className={`tone-${signedTone(t.shownPnlUsd)}`}>
                        {formatSignedUsd(t.shownPnlUsd)}
                      </td>
                      <td className={`tone-${signedTone(t.realPnlUsd)}`}>
                        {formatSignedUsd(t.realPnlUsd)}
                      </td>
                      <td className={`tone-${signedTone(t.realizedUsd)}`}>
                        {formatSignedUsd(t.realizedUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function PnlStat({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value tone-${signedTone(value)}`}>
        {value === null ? "—" : formatSignedUsd(value)}
      </div>
    </div>
  );
}

/* ---------------- Value history ---------------- */

function ValueHistoryCard({ address }: { address: string }) {
  const session = useWalletSession();
  const signedIn = session.state.status === "signed-in";
  const history = useApi<ValueHistory | "signed-out">(
    signedIn ? `history:${address}` : null,
    () =>
      api.valueHistory(30).catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) return "signed-out" as const;
        throw e;
      }),
    300_000,
  );
  const needsSignIn = !signedIn || history.data === "signed-out";

  return (
    <Card className="insight">
      <h2>Real vs shown value over time</h2>
      {needsSignIn ? (
        <SignInGate session={session} what="Value history" />
      ) : history.error && !history.data ? (
        <ErrorNote message={history.error} onRetry={history.reload} />
      ) : !history.data || history.data === "signed-out" ? (
        <Skeleton lines={4} />
      ) : (
        <HistoryChart points={history.data.points} />
      )}
    </Card>
  );
}

const W = 600;
const H = 220;
const PAD = { top: 12, right: 12, bottom: 26, left: 12 };

function HistoryChart({ points }: { points: ValueHistory["points"] }) {
  const geometry = scaleSeries(points, W, H, PAD);
  if (!geometry) {
    return (
      <p className="muted">
        History starts building once you sign in and keep the app open or alerts on.
      </p>
    );
  }
  const last = points.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a));
  const day = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
  return (
    <>
      <div className="chart-legend">
        <span>
          <i className="swatch swatch-shown" /> Shown {formatUsd(last.shownUsd)}
        </span>
        <span>
          <i className="swatch swatch-real" /> Real {formatUsd(last.realUsd)}
        </span>
      </div>
      <svg
        className="chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Shown value ${formatUsd(last.shownUsd)} and real value ${formatUsd(last.realUsd)} over time`}
        preserveAspectRatio="none"
      >
        <line className="chart-grid" x1={PAD.left} x2={W - PAD.right} y1={PAD.top} y2={PAD.top} />
        <line
          className="chart-grid"
          x1={PAD.left}
          x2={W - PAD.right}
          y1={H - PAD.bottom}
          y2={H - PAD.bottom}
        />
        <path className="chart-line chart-shown" d={geometry.shownPath} />
        <path className="chart-line chart-real" d={geometry.realPath} />
      </svg>
      <div className="chart-axis">
        <span>{day(geometry.firstAt)}</span>
        <span>
          {formatUsd(geometry.min)} – {formatUsd(geometry.max)}
        </span>
        <span>{day(geometry.lastAt)}</span>
      </div>
    </>
  );
}
