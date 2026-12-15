"use client";

import { motion } from "framer-motion";
import { AlertTriangle, ArrowLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { api, type RealValue, type ValuedHolding } from "@/lib/api";
import { formatAmount, formatPct, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Badge, Skeleton } from "./ui/misc";
import { useApi } from "./use-api";

const SPRING = { type: "spring", stiffness: 380, damping: 32 } as const;

/* Small pieces shared by the Alerts, Explore, Check and Account screens. */

export function PageHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="grid gap-1">
      <h1 className="m-0 text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
    </header>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {children}
    </Link>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="m-0 mt-2 text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">
      {children}
    </h2>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center gap-3 rounded-lg border border-bad/30 bg-bad/10 px-4 py-3 text-sm text-bad"
    >
      <AlertTriangle className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function TokenAvatar({
  src,
  symbol,
  size = 40,
}: {
  src: string | null;
  symbol: string;
  size?: number;
}) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        className="shrink-0 rounded-full bg-surface-2 object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full bg-surface-3 text-[12px] font-semibold text-muted-foreground"
      style={{ width: size, height: size }}
    >
      {symbol.slice(0, 2).toUpperCase()}
    </span>
  );
}

/** A stack of skeleton rows sized like a loaded list row. */
export function RowsSkeleton({ rows, rowClassName }: { rows: number; rowClassName?: string }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="grid gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={cn("h-14 w-full", rowClassName)} />
      ))}
    </div>
  );
}

export function severityBadgeClass(gapPct: number) {
  return gapPct >= 0.2
    ? "bg-bad/15 text-bad"
    : gapPct >= 0.05
      ? "bg-warn/15 text-warn"
      : "bg-good/15 text-good";
}

/** Shown value vs "if you sold now" for a wallet. `linkToExit` adds the per-token exit options link. */
export function RealValueView({ address, linkToExit }: { address: string; linkToExit: boolean }) {
  const state = useApi(`real-value:${address}`, () => api.realValue(address), 60_000);

  if (state.error && !state.data) return <ErrorNote message={state.error} onRetry={state.reload} />;
  if (!state.data) return <RealValueSkeleton />;
  return <RealValueBody value={state.data} linkToExit={linkToExit} refreshing={state.loading} />;
}

export function RealValueSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="grid gap-4">
      <Skeleton className="h-[184px] w-full rounded-lg" />
      <Skeleton className="h-[296px] w-full rounded-lg" />
    </div>
  );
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
      <Card>
        <div className="grid gap-2 p-5">
          <div className="text-[13px] text-muted-foreground">If you sold everything now</div>
          <div className="text-[40px] leading-none font-semibold tracking-tight">
            {formatUsd(totals.ifSoldNowUsd)}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>
              Wallets show{" "}
              <strong className="font-semibold text-foreground">
                {formatUsd(totals.shownValueUsd)}
              </strong>
            </span>
            {totals.gapUsd > 0.005 && (
              <Badge variant="bad">
                −{formatUsd(totals.gapUsd)} ({formatPct(totals.gapPct)})
              </Badge>
            )}
          </div>
          <p className="m-0 text-[13px] text-faint" aria-live="polite">
            Calculated from each token&apos;s CoinGecko pool liquidity: the price drop your own sale
            would cause.
            {refreshing && <span> Updating…</span>}
          </p>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3 text-[12px] font-medium text-faint">
          <span>Token</span>
          <span>Shown → if sold now</span>
        </div>
        {value.holdings.length === 0 && (
          <p className="m-0 p-5 text-sm text-muted-foreground">
            No tokens CoinGecko tracks in this wallet.
          </p>
        )}
        <ul className="m-0 list-none p-0">
          {value.holdings.map((h, i) => (
            <HoldingRow key={h.mint} holding={h} linkToExit={linkToExit} index={i} />
          ))}
        </ul>
        {value.untrackedCount > 0 && (
          <div className="border-t border-border px-5 py-3 text-[13px] text-muted-foreground">
            {value.untrackedCount} {value.untrackedCount === 1 ? "token" : "tokens"} not tracked by
            CoinGecko
          </div>
        )}
        {value.notCheckedCount > 0 && (
          <div className="border-t border-border px-5 py-3 text-[13px] text-muted-foreground">
            {value.notCheckedCount} more {value.notCheckedCount === 1 ? "token" : "tokens"} not
            checked (wallet has over 300)
          </div>
        )}
      </Card>
      <CoinGeckoAttribution />
    </>
  );
}

function HoldingRow({
  holding: h,
  linkToExit,
  index,
}: {
  holding: ValuedHolding;
  linkToExit: boolean;
  index: number;
}) {
  const body = (
    <>
      <TokenAvatar src={h.imageUrl} symbol={h.symbol} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-semibold">{h.symbol}</div>
        <div className="truncate text-[13px] text-muted-foreground">{formatAmount(h.amount)}</div>
      </div>
      <div className="grid justify-items-end gap-0.5">
        <div className="text-[13px] text-faint">{formatUsd(h.shownValueUsd)}</div>
        <div className="text-[15px] font-semibold">{formatUsd(h.ifSoldNowUsd)}</div>
        {h.noLiquidity ? (
          <Badge variant="bad">no pool liquidity</Badge>
        ) : (
          h.gapUsd >= 0.01 && (
            <Badge className={severityBadgeClass(h.gapPct)}>−{formatPct(h.gapPct)}</Badge>
          )
        )}
      </div>
      {linkToExit && <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />}
    </>
  );
  const row = "flex items-center gap-3 px-5 py-3.5";
  return (
    <motion.li
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING, delay: Math.min(index, 8) * 0.03 }}
      className="border-t border-border first:border-t-0"
    >
      {linkToExit ? (
        <Link
          className={cn(row, "transition-colors hover:bg-surface-2")}
          href={`/exit/${h.mint}`}
          aria-label={`Exit options for ${h.symbol}`}
        >
          {body}
        </Link>
      ) : (
        <div className={row}>{body}</div>
      )}
    </motion.li>
  );
}
