"use client";

import { motion } from "framer-motion";
import { ChevronRight } from "lucide-react";
import Link from "next/link";

import { api, ApiError, type Pnl, type Risk, type ValueHistory } from "@/lib/api";
import { scaleSeries } from "@/lib/chart";
import { formatSignedUsd, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { SignInGate } from "./sign-in-gate";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Skeleton } from "./ui/misc";
import { useApi } from "./use-api";
import { useWalletSession } from "./use-wallet-session";

const H2 = "m-0 text-[15px] font-semibold";
const CARD = "grid gap-4 p-5";

function ErrorBlock({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="grid gap-3">
      <p className="m-0 text-sm text-bad" role="alert">
        {message}
      </p>
      <Button variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** Risk, profit/loss and value history for a wallet. Shown below the holdings. */
export function HoldingInsights({ address }: { address: string }) {
  const state = useApi(`insights:${address}`, () => api.insights(address), 120_000);
  return (
    <section className="grid gap-3" aria-labelledby="insights-title">
      <h2 id="insights-title" className="m-0 text-[13px] font-medium text-muted-foreground">
        While you hold
      </h2>
      {state.error && !state.data ? (
        <Card className={CARD}>
          <ErrorBlock message={state.error} onRetry={state.reload} />
        </Card>
      ) : !state.data ? (
        <div className="grid gap-3" aria-busy aria-label="Loading risk and profit">
          <Skeleton className="h-[220px] rounded-lg" />
          <Skeleton className="h-[150px] rounded-lg" />
        </div>
      ) : (
        <>
          <RiskCard risk={state.data.risk} wallet={address} />
          <PnlCard pnl={state.data.pnl} />
        </>
      )}
      <ValueHistoryCard address={address} />
      <CoinGeckoAttribution />
    </section>
  );
}

/* ---------------- Risk ---------------- */

const LEVEL_TONE = {
  low: { text: "text-good", bg: "bg-good", badge: "border-good/30 bg-good/10 text-good" },
  medium: { text: "text-warn", bg: "bg-warn", badge: "border-warn/30 bg-warn/10 text-warn" },
  high: { text: "text-bad", bg: "bg-bad", badge: "border-bad/30 bg-bad/10 text-bad" },
} as const;

function Meter({ value, className, label }: { value: number; className: string; label?: string }) {
  return (
    <div
      className={cn("h-2 overflow-hidden rounded-full bg-surface-3", !label && "h-1")}
      {...(label
        ? {
            role: "meter",
            "aria-label": label,
            "aria-valuemin": 0,
            "aria-valuemax": 100,
            "aria-valuenow": Math.round(value),
          }
        : { "aria-hidden": true })}
    >
      <motion.span
        className={cn("block h-full origin-left rounded-full", className)}
        style={{ width: `${clamp(value)}%` }}
        initial={{ scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ type: "spring", stiffness: 200, damping: 30 }}
      />
    </div>
  );
}

export function RiskCard({ risk, wallet }: { risk: Risk; wallet?: string }) {
  const tone = LEVEL_TONE[risk.level];
  return (
    <Card className={CARD}>
      <div className="flex items-center justify-between gap-3">
        <h3 className={H2}>Wallet risk score</h3>
        <span
          className={cn(
            "rounded-full border px-2 py-0.5 text-[12px] font-semibold capitalize",
            tone.badge,
          )}
        >
          {risk.level}
        </span>
      </div>
      <div className="flex items-baseline gap-2">
        <span className={cn("text-[40px] leading-none font-semibold tracking-tight", tone.text)}>
          {Math.round(risk.score)}
        </span>
        <span className="text-[13px] text-muted-foreground">/ 100 · higher is riskier</span>
      </div>
      <Meter value={risk.score} className={tone.bg} label="Wallet risk score" />

      {risk.factors.length > 0 && (
        <ul className="m-0 grid list-none gap-3 p-0">
          {risk.factors.map((f) => (
            <li key={f.key} className="grid gap-1">
              <div className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="font-medium">{f.label}</span>
                <span className="shrink-0 text-[12px] text-muted-foreground">
                  {Math.round(f.value)} / 100 · weight {f.weightPct}%
                </span>
              </div>
              <Meter value={f.value} className="bg-muted-foreground/60" />
              <div className="text-[12px] text-muted-foreground">{f.detail}</div>
            </li>
          ))}
        </ul>
      )}

      {risk.tokens.length > 0 && (
        <div className="grid gap-2">
          <h4 className="m-0 text-[13px] font-medium text-muted-foreground">Riskiest tokens</h4>
          <ul className="m-0 grid list-none gap-1 p-0">
            {risk.tokens.map((t) => (
              <li key={t.mint}>
                <Link
                  href={
                    wallet
                      ? `/exit/${t.mint}?wallet=${encodeURIComponent(wallet)}`
                      : `/exit/${t.mint}`
                  }
                  className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-surface-2"
                >
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="flex items-baseline justify-between gap-3">
                      <strong className="text-[14px]">{t.symbol}</strong>
                      <span className="text-[12px] text-muted-foreground">
                        score {Math.round(t.score)} · {formatUsd(t.valueUsd)}
                      </span>
                    </span>
                    {t.reasons.length > 0 && (
                      <span className="text-[12px] text-muted-foreground">
                        {t.reasons.join(" · ")}
                      </span>
                    )}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));

/* ---------------- Profit / loss ---------------- */

function signedTone(v: number | null): string {
  return v === null || v === 0 ? "text-muted-foreground" : v > 0 ? "text-good" : "text-bad";
}

export function PnlCard({ pnl }: { pnl: Pnl }) {
  const TH = "px-3 py-2 text-[11px] font-medium whitespace-nowrap text-muted-foreground";
  const TD = "px-3 py-2.5 whitespace-nowrap text-right";
  return (
    <Card className={CARD}>
      <h3 className={H2}>Real profit / loss</h3>
      {!pnl.available ? (
        <p className="m-0 text-[13px] text-muted-foreground">
          {pnl.reason ?? "Profit and loss is unavailable."}
        </p>
      ) : (
        <>
          <dl className="m-0 grid grid-cols-3 gap-3">
            <PnlStat label="Realized" value={pnl.realizedUsd} />
            <PnlStat label="Unrealized, as shown" value={pnl.shownUnrealizedUsd} />
            <PnlStat label="Unrealized, real" value={pnl.realUnrealizedUsd} />
          </dl>
          {pnl.tokens.length > 0 && (
            <div className="-mx-5 overflow-x-auto">
              <table className="w-full border-collapse text-[13px]">
                <caption className="sr-only">Profit and loss by token</caption>
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col" className={cn(TH, "pl-5 text-left")}>
                      Token
                    </th>
                    <th scope="col" className={cn(TH, "text-right")}>
                      Cost
                    </th>
                    <th scope="col" className={cn(TH, "text-right")}>
                      Shown P/L
                    </th>
                    <th scope="col" className={cn(TH, "text-right")}>
                      Real P/L
                    </th>
                    <th scope="col" className={cn(TH, "pr-5 text-right")}>
                      Realized
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pnl.tokens.map((t) => (
                    <tr key={t.mint} className="border-b border-border last:border-0">
                      <th scope="row" className={cn(TD, "pl-5 text-left font-medium")}>
                        {t.symbol}
                      </th>
                      <td className={TD}>{formatUsd(t.costBasisUsd)}</td>
                      <td className={cn(TD, signedTone(t.shownPnlUsd))}>
                        {formatSignedUsd(t.shownPnlUsd)}
                      </td>
                      <td className={cn(TD, signedTone(t.realPnlUsd))}>
                        {formatSignedUsd(t.realPnlUsd)}
                      </td>
                      <td className={cn(TD, "pr-5", signedTone(t.realizedUsd))}>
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
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={cn("m-0 truncate text-[17px] font-semibold", signedTone(value))}>
        {value === null ? "—" : formatSignedUsd(value)}
      </dd>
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
    <Card className={CARD}>
      <h3 className={H2}>Real vs shown value over time</h3>
      {needsSignIn ? (
        <SignInGate session={session} what="Value history" />
      ) : history.error && !history.data ? (
        <ErrorBlock message={history.error} onRetry={history.reload} />
      ) : !history.data || history.data === "signed-out" ? (
        <Skeleton className="h-[200px]" />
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
      <p className="m-0 text-[13px] text-muted-foreground">
        History starts building once you sign in and keep the app open or alerts on.
      </p>
    );
  }
  const last = points.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a));
  const day = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
  return (
    <div className="grid gap-2">
      <div className="flex gap-4 text-[12px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <i className="inline-block h-0.5 w-3 rounded-full bg-muted-foreground" aria-hidden />
          Shown {formatUsd(last.shownUsd)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="inline-block h-0.5 w-3 rounded-full bg-primary" aria-hidden />
          Real {formatUsd(last.realUsd)}
        </span>
      </div>
      <svg
        className="h-[180px] w-full"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Shown value ${formatUsd(last.shownUsd)} and real value ${formatUsd(last.realUsd)} over time`}
        preserveAspectRatio="none"
      >
        {[PAD.top, H - PAD.bottom].map((y) => (
          <line
            key={y}
            x1={PAD.left}
            x2={W - PAD.right}
            y1={y}
            y2={y}
            stroke="var(--ui-border)"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <path
          d={geometry.shownPath}
          fill="none"
          stroke="var(--ui-muted)"
          strokeWidth={1.5}
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />
        <motion.path
          d={geometry.realPath}
          fill="none"
          stroke="var(--ui-accent)"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <div className="flex justify-between text-[11px] text-faint">
        <span>{day(geometry.firstAt)}</span>
        <span>
          {formatUsd(geometry.min)} – {formatUsd(geometry.max)}
        </span>
        <span>{day(geometry.lastAt)}</span>
      </div>
    </div>
  );
}
