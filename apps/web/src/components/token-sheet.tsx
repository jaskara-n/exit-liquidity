"use client";

import { motion } from "framer-motion";
import { ArrowRight, Check, Timer } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { api, type ExitOption, type ValuedHolding } from "@/lib/api";
import { formatAmount, formatDuration, formatSignedUsd, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/misc";
import { Sheet, SheetContent } from "./ui/sheet";
import { useApi } from "./use-api";

/** Where the sheet's two buttons go. The exit page reads `option` and `mode`. */
export function sellHref(wallet: string, mint: string, optionId?: string) {
  const q = new URLSearchParams({ wallet });
  if (optionId) q.set("option", optionId);
  return `/exit/${mint}?${q.toString()}`;
}

export function autoExitHref(wallet: string, mint: string) {
  const q = new URLSearchParams({ wallet, mode: "auto" });
  return `/exit/${mint}?${q.toString()}#auto-exit`;
}

/**
 * Bottom sheet for one token: each way out as a dollar amount, set against
 * dumping it all now. It lists choices only — nothing here sells. One tap on
 * the footer goes to sell confirm (with the picked option) or to auto exit.
 */
export function TokenSheet({
  wallet,
  holding,
  open,
  onOpenChange,
}: {
  wallet: string;
  /** Kept after closing so the sheet can animate out with its content. */
  holding: ValuedHolding | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={open && holding !== null} onOpenChange={onOpenChange}>
      {holding && (
        <SheetContent
          title={`Ways out of ${holding.symbol}`}
          description={`${formatAmount(holding.amount)} ${holding.symbol} · ${formatUsd(holding.shownValueUsd)} shown`}
        >
          <SheetBody key={`${wallet}:${holding.mint}`} wallet={wallet} holding={holding} />
        </SheetContent>
      )}
    </Sheet>
  );
}

function SheetBody({ wallet, holding }: { wallet: string; holding: ValuedHolding }) {
  const state = useApi(
    `exit:${wallet}:${holding.mint}`,
    () => api.exitOptions(wallet, holding.mint),
    60_000,
  );
  const [picked, setPicked] = useState<string | null>(null);

  if (state.error && !state.data) {
    return (
      <div className="grid gap-3">
        <p className="m-0 text-sm text-bad" role="alert">
          {state.error}
        </p>
        <Button variant="secondary" onClick={state.reload}>
          Try again
        </Button>
      </div>
    );
  }

  if (!state.data) return <SheetSkeleton />;

  const { analysis, balance, token } = state.data;
  if (!analysis || balance.sellableAmount <= 0) {
    return (
      <div className="grid gap-4">
        <p className="m-0 text-sm text-muted-foreground">
          {balance.sellableAmount <= 0
            ? `Nothing in this wallet's ${token.symbol} balance can be sold right now.`
            : `CoinGecko lists no pool with liquidity for ${token.symbol}, so there is nothing to sell into.`}
        </p>
        <CoinGeckoAttribution />
      </div>
    );
  }

  const dump = analysis.dumpNow;
  const options = [dump, ...analysis.options];
  const best = analysis.options.reduce<ExitOption | null>(
    (a, o) => (a === null || o.receiveUsd > a.receiveUsd ? o : a),
    null,
  );
  const selectedId = picked ?? best?.id ?? dump.id;

  return (
    <div className="grid gap-4">
      <p className="m-0 text-[13px] text-muted-foreground">
        Estimates for selling {formatAmount(analysis.amount)} {token.symbol}. These are choices to
        compare, not orders — nothing sells until you confirm in your wallet.
      </p>

      <div role="radiogroup" aria-label="Exit options" className="grid gap-2">
        {options.map((o, i) => (
          <motion.div
            key={o.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.04, type: "spring", stiffness: 420, damping: 34 }}
          >
            <OptionRow
              option={o}
              dumpUsd={dump.receiveUsd}
              selected={o.id === selectedId}
              onSelect={() => setPicked(o.id)}
            />
          </motion.div>
        ))}
      </div>

      <div className="sticky bottom-0 -mx-5 grid gap-2 border-t border-border bg-surface px-5 pt-3">
        <Button asChild size="lg">
          <Link href={sellHref(wallet, holding.mint, selectedId)}>
            Review sale
            <ArrowRight aria-hidden />
          </Link>
        </Button>
        <Button asChild size="lg" variant="secondary">
          <Link href={autoExitHref(wallet, holding.mint)}>
            <Timer aria-hidden />
            Set up auto exit
          </Link>
        </Button>
        <CoinGeckoAttribution className="pt-1" />
      </div>
    </div>
  );
}

export function OptionRow({
  option,
  dumpUsd,
  selected,
  onSelect,
}: {
  option: ExitOption;
  dumpUsd: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const isDump = option.kind === "dump";
  const delta = option.receiveUsd - dumpUsd;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors",
        selected
          ? "border-primary bg-primary/8"
          : "border-border bg-surface-2/40 hover:bg-surface-2",
      )}
    >
      <span
        className={cn(
          "grid size-5 shrink-0 place-items-center rounded-full border",
          selected ? "border-primary bg-primary text-primary-foreground" : "border-border-strong",
        )}
        aria-hidden
      >
        {selected && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{option.title}</span>
        <span className="block text-[12px] text-muted-foreground">
          {isDump
            ? "Sell everything in one go"
            : option.durationHours > 0
              ? `${option.parts.length} parts over ${formatDuration(option.durationHours)}`
              : option.summary}
        </span>
      </span>
      <span className="flex flex-col items-end">
        <span className="text-[17px] font-semibold">{formatUsd(option.receiveUsd)}</span>
        <span
          className={cn(
            "text-[12px] font-medium",
            isDump ? "text-muted-foreground" : delta >= 0 ? "text-good" : "text-bad",
          )}
        >
          {isDump ? "dump now" : `${formatSignedUsd(delta)} vs dump now`}
        </span>
      </span>
    </button>
  );
}

function SheetSkeleton() {
  return (
    <div className="grid gap-4" aria-busy aria-label="Loading exit options">
      <Skeleton className="h-4 w-4/5" />
      <div className="grid gap-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[66px] rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-12 rounded-md" />
      <Skeleton className="h-12 rounded-md" />
    </div>
  );
}
