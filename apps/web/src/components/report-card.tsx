"use client";

import { motion } from "framer-motion";
import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";

import { api, type ReportCard } from "@/lib/api";
import { formatAmount, formatPct, formatUsd } from "@/lib/format";
import { priceResolutionLabel, REPORT_PAGE_SIZE, rotateHoursToLocal } from "@/lib/report";
import { explorerTx } from "@/lib/sign-and-send";
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { CountUp } from "./count-up";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Skeleton } from "./ui/misc";
import { useApi } from "./use-api";

export function ReportCardView({ address }: { address: string }) {
  const state = useApi(`report:${address}`, () => api.reportCard(address));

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
  if (!state.data) return <ReportSkeleton />;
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

const H2 = "m-0 text-[15px] font-semibold";

export function ReportBody({ report }: { report: ReportCard }) {
  const { totals, habits, period } = report;

  if (!report.available) {
    return (
      <div className="grid gap-4">
        <Card className="grid gap-1 p-5">
          <h2 className={H2}>Report card unavailable</h2>
          <p className="m-0 text-[13px] text-muted-foreground">
            {report.reason ?? "No report could be built for this wallet."}
          </p>
        </Card>
        <CoinGeckoAttribution />
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <Card className="grid gap-2 p-5">
        <div className="text-[13px] font-medium text-muted-foreground">
          Slippage cost across your sales
        </div>
        <CountUp
          value={totals.slippageUsd}
          format={formatUsd}
          className="block text-[44px] leading-none font-semibold tracking-tight text-bad"
        />
        <div className="text-[13px] font-medium text-bad">
          {formatPct(totals.slippagePct)} of what you sold
        </div>
        <p className="m-0 text-[12px] text-faint">
          Slippage cost = market value at the time (CoinGecko price) − what you received, including
          fees and price impact.
        </p>
        {period.from && period.to && (
          <p className="m-0 text-[12px] text-faint">
            {formatDay(period.from)} to {formatDay(period.to)} · {report.transactionsChecked}{" "}
            transactions checked
          </p>
        )}
      </Card>

      <Card className="grid gap-4 p-5">
        <StatGrid
          stats={[
            ["Sales", String(totals.sales)],
            ["Total sold", formatUsd(totals.soldUsd)],
            ["Median sale", formatUsd(habits.medianSaleUsd)],
          ]}
        />
        {totals.worst && (
          <p className="m-0 text-[13px]">
            Worst sale: <strong>{totals.worst.symbol}</strong>,{" "}
            <span className="text-bad">
              {formatUsd(totals.worst.slippageUsd)} ({formatPct(totals.worst.slippagePct)})
            </span>{" "}
            <ExplorerLink signature={totals.worst.signature}>View on Solana Explorer</ExplorerLink>
          </p>
        )}
        {report.unpriced > 0 && (
          <p className="m-0 rounded-md border border-warn/30 bg-warn/10 px-4 py-3 text-[13px] text-warn">
            {report.unpriced} {report.unpriced === 1 ? "sale" : "sales"} could not be priced and{" "}
            {report.unpriced === 1 ? "is" : "are"} left out of these numbers.
          </p>
        )}
      </Card>

      <Card className="grid gap-4 p-5">
        <h2 className={H2}>Habits</h2>
        <StatGrid
          stats={[
            ["Sold in one go", formatPct(habits.inOneGoPct, 0)],
            ["Sold in parts", formatPct(habits.inPartsPct, 0)],
            [
              "Right after a price drop",
              `${habits.afterDropCount} (${formatPct(habits.afterDropPct, 0)})`,
            ],
          ]}
        />
        <HourChart byHourUtc={habits.byHourUtc} />
      </Card>

      <SalesTable sales={report.sales} />
      <CoinGeckoAttribution />
    </div>
  );
}

function StatGrid({ stats }: { stats: [string, string][] }) {
  return (
    <dl className="m-0 grid grid-cols-3 gap-3">
      {stats.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-[11px] text-muted-foreground">{label}</dt>
          <dd className="m-0 truncate text-[17px] font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ExplorerLink({ signature, children }: { signature: string; children: React.ReactNode }) {
  return (
    <a
      className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
      href={explorerTx(signature)}
      target="_blank"
      rel="noreferrer"
    >
      {children}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

function HourChart({ byHourUtc }: { byHourUtc: number[] }) {
  // The API counts by UTC hour; show the viewer's own clock.
  const hours = useMemo(
    () => rotateHoursToLocal(byHourUtc, new Date().getTimezoneOffset()),
    [byHourUtc],
  );
  const max = Math.max(...hours, 1);
  const busiest = hours.indexOf(Math.max(...hours));
  return (
    <figure className="m-0 grid gap-2">
      <figcaption className="text-[12px] text-muted-foreground">
        Sales by hour of day (your local time)
      </figcaption>
      <div
        className="flex h-20 items-end gap-[3px]"
        role="img"
        aria-label={`Number of sales by local hour of day. Busiest hour: ${String(busiest).padStart(2, "0")}:00 with ${hours[busiest] ?? 0} sales.`}
      >
        {hours.map((count, hour) => (
          <div
            key={hour}
            className="flex h-full flex-1 items-end"
            title={`${hour}:00 · ${count} sales`}
          >
            <motion.div
              initial={{ scaleY: 0 }}
              animate={{ scaleY: 1 }}
              transition={{ delay: hour * 0.015, type: "spring", stiffness: 300, damping: 30 }}
              className={cn(
                "w-full origin-bottom rounded-t-[3px]",
                count === 0 ? "bg-surface-3" : "bg-primary",
              )}
              style={{ height: `${count === 0 ? 2 : Math.max(6, (count / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="relative h-4 text-[11px] text-faint" aria-hidden>
        {[0, 6, 12, 18].map((h) => (
          <span key={h} className="absolute" style={{ left: `${(h / 24) * 100}%` }}>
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
      <Card className="grid gap-1 p-5">
        <h2 className={H2}>Sales</h2>
        <p className="m-0 text-[13px] text-muted-foreground">No priced sales found.</p>
      </Card>
    );
  }
  const TH = "px-3 py-2 text-left text-[11px] font-medium whitespace-nowrap text-muted-foreground";
  const TD = "px-3 py-2.5 whitespace-nowrap";
  return (
    <Card className="grid gap-3 p-5">
      <h2 className={H2}>Sales</h2>
      <div className="-mx-5 overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <caption className="sr-only">Past sales with slippage cost</caption>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className={cn(TH, "pl-5")}>
                When
              </th>
              <th scope="col" className={TH}>
                Token
              </th>
              <th scope="col" className={cn(TH, "text-right")}>
                Amount
              </th>
              <th scope="col" className={cn(TH, "text-right")}>
                Market value
              </th>
              <th scope="col" className={cn(TH, "text-right")}>
                Received
              </th>
              <th scope="col" className={cn(TH, "text-right")}>
                Slippage
              </th>
              <th scope="col" className={cn(TH, "pr-5")}>
                Price from
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, shown).map((s) => (
              <tr key={s.signature} className="border-b border-border last:border-0">
                <td className={cn(TD, "pl-5")}>
                  <a
                    className="text-primary underline-offset-4 hover:underline"
                    href={explorerTx(s.signature)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {formatWhen(s.at)}
                  </a>
                </td>
                <td className={cn(TD, "font-medium")}>{s.symbol}</td>
                <td className={cn(TD, "text-right")}>{formatAmount(s.amount)}</td>
                <td className={cn(TD, "text-right")}>{formatUsd(s.marketValueUsd)}</td>
                <td className={cn(TD, "text-right")}>{formatUsd(s.receivedUsd)}</td>
                <td className={cn(TD, "text-right", s.slippageUsd > 0 && "text-bad")}>
                  {formatUsd(s.slippageUsd)} ({formatPct(s.slippagePct)})
                </td>
                <td className={cn(TD, "pr-5 text-faint")}>
                  {priceResolutionLabel(s.priceResolution)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="m-0 text-[12px] text-faint" role="status">
        Showing {Math.min(shown, sorted.length)} of {sorted.length}
      </p>
      {shown < sorted.length && (
        <Button variant="secondary" onClick={() => setShown((n) => n + REPORT_PAGE_SIZE)}>
          Show more
        </Button>
      )}
    </Card>
  );
}

function ReportSkeleton() {
  return (
    <div className="grid gap-4" aria-busy aria-label="Loading report card">
      <Skeleton className="h-[178px] rounded-lg" />
      <Skeleton className="h-[110px] rounded-lg" />
      <Skeleton className="h-[230px] rounded-lg" />
    </div>
  );
}
