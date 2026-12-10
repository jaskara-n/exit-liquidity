"use client";

import { useMemo, useState } from "react";

import { api, type ReportCard } from "@/lib/api";
import { formatAmount, formatPct, formatUsd } from "@/lib/format";
import { priceResolutionLabel, REPORT_PAGE_SIZE, rotateHoursToLocal } from "@/lib/report";
import { explorerTx } from "@/lib/sign-and-send";

import { Attribution, Card, ErrorNote, Skeleton, Stat } from "./ui";
import { useApi } from "./use-api";

export function ReportCardView({ address }: { address: string }) {
  const state = useApi(`report:${address}`, () => api.reportCard(address));

  if (state.error && !state.data) return <ErrorNote message={state.error} onRetry={state.reload} />;
  if (!state.data) {
    return (
      <Card>
        <Skeleton lines={6} />
      </Card>
    );
  }
  return <ReportBody report={state.data} />;
}

const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export function ReportBody({ report }: { report: ReportCard }) {
  const { totals, habits, period } = report;

  if (!report.available) {
    return (
      <>
        <Card>
          <h2>Report card unavailable</h2>
          <p className="muted">{report.reason ?? "No report could be built for this wallet."}</p>
        </Card>
        <Attribution />
      </>
    );
  }

  return (
    <>
      <Card className="hero">
        <div className="hero-label">Slippage cost across your sales</div>
        <div className="hero-value tone-bad">{formatUsd(totals.slippageUsd)}</div>
        <div className="hero-compare">
          <span className="pill pill-bad">{formatPct(totals.slippagePct)} of what you sold</span>
        </div>
        <p className="hero-note">
          Slippage cost = market value at the time (CoinGecko price) − what you received, including
          fees and price impact.
        </p>
        {period.from && period.to && (
          <p className="hero-note">
            {formatDay(period.from)} to {formatDay(period.to)} · {report.transactionsChecked}{" "}
            transactions checked
          </p>
        )}
      </Card>

      <Card>
        <div className="stats-grid">
          <Stat label="Sales" value={totals.sales} />
          <Stat label="Total sold" value={formatUsd(totals.soldUsd)} />
          <Stat label="Median sale" value={formatUsd(habits.medianSaleUsd)} />
        </div>
        {totals.worst && (
          <p className="small report-worst">
            Worst sale: <strong>{totals.worst.symbol}</strong>,{" "}
            <span className="tone-bad">
              {formatUsd(totals.worst.slippageUsd)} ({formatPct(totals.worst.slippagePct)})
            </span>{" "}
            <a
              className="link"
              href={explorerTx(totals.worst.signature)}
              target="_blank"
              rel="noreferrer"
            >
              View on Solscan
            </a>
          </p>
        )}
        {report.unpriced > 0 && (
          <p className="notice small">
            {report.unpriced} {report.unpriced === 1 ? "sale" : "sales"} could not be priced and{" "}
            {report.unpriced === 1 ? "is" : "are"} left out of these numbers.
          </p>
        )}
      </Card>

      <Card>
        <h2>Habits</h2>
        <div className="stats-grid">
          <Stat label="Sold in one go" value={formatPct(habits.inOneGoPct, 0)} />
          <Stat label="Sold in parts" value={formatPct(habits.inPartsPct, 0)} />
          <Stat
            label="Right after a price drop"
            value={`${habits.afterDropCount} (${formatPct(habits.afterDropPct, 0)})`}
          />
        </div>
        <HourChart byHourUtc={habits.byHourUtc} />
      </Card>

      <SalesTable sales={report.sales} />
      <Attribution />
    </>
  );
}

function HourChart({ byHourUtc }: { byHourUtc: number[] }) {
  // The API counts by UTC hour; show the viewer's own clock.
  const hours = useMemo(
    () => rotateHoursToLocal(byHourUtc, new Date().getTimezoneOffset()),
    [byHourUtc],
  );
  const max = Math.max(...hours, 1);
  return (
    <figure className="hour-chart">
      <figcaption className="label">Sales by hour of day (your local time)</figcaption>
      <div className="hour-bars" role="img" aria-label="Number of sales by local hour of day">
        {hours.map((count, hour) => (
          <div key={hour} className="hour-col" title={`${hour}:00 · ${count} sales`}>
            <div
              className={`hour-bar ${count === 0 ? "hour-bar-empty" : ""}`}
              style={{ height: `${count === 0 ? 2 : Math.max(6, (count / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="hour-axis" aria-hidden>
        {[0, 6, 12, 18].map((h) => (
          <span key={h} style={{ left: `${(h / 24) * 100}%` }}>
            {String(h).padStart(2, "0")}:00
          </span>
        ))}
      </div>
    </figure>
  );
}

function SalesTable({ sales }: { sales: ReportCard["sales"] }) {
  const [shown, setShown] = useState(REPORT_PAGE_SIZE);
  const sorted = useMemo(
    () => [...sales].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    [sales],
  );
  if (sorted.length === 0) {
    return (
      <Card>
        <h2>Sales</h2>
        <p className="muted">No priced sales found.</p>
      </Card>
    );
  }
  return (
    <Card>
      <h2>Sales</h2>
      <div className="table-wrap">
        <table className="pnl-table sales-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Token</th>
              <th>Amount</th>
              <th>Market value</th>
              <th>Received</th>
              <th>Slippage</th>
              <th>Price from</th>
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, shown).map((s) => (
              <tr key={s.signature}>
                <td>
                  <a
                    className="link"
                    href={explorerTx(s.signature)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {formatWhen(s.at)}
                  </a>
                </td>
                <td>{s.symbol}</td>
                <td>{formatAmount(s.amount)}</td>
                <td>{formatUsd(s.marketValueUsd)}</td>
                <td>{formatUsd(s.receivedUsd)}</td>
                <td className={s.slippageUsd > 0 ? "tone-bad" : ""}>
                  {formatUsd(s.slippageUsd)} ({formatPct(s.slippagePct)})
                </td>
                <td className="faint">{priceResolutionLabel(s.priceResolution)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="faint small">
        Showing {Math.min(shown, sorted.length)} of {sorted.length}
      </p>
      {shown < sorted.length && (
        <button
          className="button secondary block"
          onClick={() => setShown((n) => n + REPORT_PAGE_SIZE)}
        >
          Show more
        </button>
      )}
    </Card>
  );
}
