"use client";

import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";

import { api, type ExitOption, type ExitOptionsResponse } from "@/lib/api";
import {
  formatAmount,
  formatDuration,
  formatPct,
  formatPrice,
  formatUsd,
  formatUsdCompact,
} from "@/lib/format";
import { explorerTx } from "@/lib/sign-and-send";

import { CoinGeckoAttribution } from "./attribution";
import { AutoModeSection } from "./auto-mode";
import { ExitLineCard } from "./exit-line";
import { ManualSell } from "./manual-sell";
import { OptionRow } from "./token-sheet";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Skeleton } from "./ui/misc";
import { useApi } from "./use-api";

const SOL_MINT = "So11111111111111111111111111111111111111112";

export function ExitScreen({
  wallet,
  mint,
  initialOptionId = null,
}: {
  wallet: string;
  mint: string;
  /** The option picked in the token sheet, so sell confirm opens on it. */
  initialOptionId?: string | null;
}) {
  const state = useApi(`exit:${wallet}:${mint}`, () => api.exitOptions(wallet, mint), 60_000);
  const [selectedId, setSelectedId] = useState<string | null>(initialOptionId);
  // Kept here so the confirmation survives the reload that follows a sale.
  const [sales, setSales] = useState<string[]>([]);
  const loaded = state.data !== null && state.data !== undefined;

  // "Set up auto exit" in the token sheet links to #auto-exit; the section only
  // exists once the data is in, so scroll to it then.
  useEffect(() => {
    if (loaded && window.location.hash === "#auto-exit") {
      document.getElementById("auto-exit")?.scrollIntoView({ block: "start" });
    }
  }, [loaded]);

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
  if (!state.data) return <ExitSkeleton />;

  const { token, balance, analysis } = state.data;
  const all = analysis ? [analysis.dumpNow, ...analysis.options] : [];
  const selected = all.find((o) => o.id === selectedId) ?? null;

  return (
    <div className="grid gap-4">
      <TokenHeader data={state.data} />

      {balance.frozen && (
        <p className="m-0 rounded-md border border-warn/30 bg-warn/10 px-4 py-3 text-[13px] text-warn">
          Part of this balance sits in a frozen token account. The token&apos;s freeze authority has
          blocked it, so it cannot be sold.
        </p>
      )}

      {sales.length > 0 && (
        <Card className="grid gap-2 border-good/30 p-5" role="status">
          <h2 className="m-0 text-[15px] font-semibold text-good">Sold</h2>
          <ul className="m-0 grid list-none gap-1 p-0 text-[13px]">
            {sales.map((sig, i) => (
              <li key={sig} className="flex justify-between">
                <span>Sale {i + 1}</span>
                <a
                  className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
                  href={explorerTx(sig)}
                  target="_blank"
                  rel="noreferrer"
                >
                  View on Solana Explorer
                  <ExternalLink className="size-3.5" aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {balance.sellableAmount <= 0 ? (
        <Card className="grid gap-1 p-5">
          <h2 className="m-0 text-[15px] font-semibold">
            {balance.amount > 0 ? "Nothing you can sell" : "Nothing left to sell"}
          </h2>
          <p className="m-0 text-[13px] text-muted-foreground">
            {balance.amount > 0
              ? token.address === SOL_MINT
                ? "What is left is needed for network fees and account deposits."
                : "Your whole balance is in frozen token accounts."
              : `This wallet holds no ${token.symbol}.`}
          </p>
        </Card>
      ) : !analysis ? (
        <Card className="grid gap-1 p-5">
          <h2 className="m-0 text-[15px] font-semibold">No way out right now</h2>
          <p className="m-0 text-[13px] text-muted-foreground">
            CoinGecko lists no pool with liquidity for {token.symbol}, so there is nothing to sell
            into.
          </p>
        </Card>
      ) : (
        <>
          <section className="grid gap-2" aria-labelledby="exit-options-title">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="exit-options-title" className="m-0 text-[15px] font-semibold">
                Exit options
              </h2>
              <span className="text-[12px] text-muted-foreground">
                Estimates from CoinGecko pool data · you choose
              </span>
            </div>
            <div role="radiogroup" aria-label="Exit options" className="grid gap-2">
              {all.map((option) => (
                <div key={option.id} className="grid gap-1">
                  <OptionRow
                    option={option}
                    dumpUsd={analysis.dumpNow.receiveUsd}
                    selected={option.id === selectedId}
                    onSelect={() => setSelectedId(option.id)}
                  />
                  {option.id === selectedId && <OptionDetail option={option} />}
                </div>
              ))}
            </div>
          </section>

          {selected ? (
            <ManualSell
              key={`${selected.id}:${sales.length}`}
              wallet={wallet}
              token={token}
              balance={balance}
              option={selected}
              onSold={(signature) => {
                setSales((s) => [...s, signature]);
                state.reload();
              }}
            />
          ) : (
            <p className="m-0 text-center text-[13px] text-muted-foreground">
              Pick an option to get a live quote.
            </p>
          )}
        </>
      )}
      <ExitLineCard wallet={wallet} mint={mint} />
      <div id="auto-exit" className="scroll-mt-20">
        <AutoModeSection wallet={wallet} token={token} balance={balance} />
      </div>
      <CoinGeckoAttribution />
    </div>
  );
}

function TokenHeader({ data }: { data: ExitOptionsResponse }) {
  const { token, balance, analysis } = data;
  const stats: [string, string][] = [
    ["You hold", formatAmount(balance.amount)],
    ["Shown value", formatUsd(analysis?.shownValueUsd ?? 0)],
    ["Price", formatPrice(token.priceUsd)],
    ["Pool liquidity", formatUsdCompact(token.liquidityUsd)],
    ["24h volume", formatUsdCompact(token.volume24hUsd)],
    ["Pools used", String(analysis?.poolsUsed ?? 0)],
  ];
  return (
    <Card className="grid gap-4 p-5">
      <div className="flex items-center gap-3">
        {token.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={token.imageUrl}
            alt=""
            width={44}
            height={44}
            className="size-11 rounded-full bg-surface-2"
          />
        ) : (
          <span
            className="grid size-11 place-items-center rounded-full bg-surface-2 text-[13px] font-bold text-muted-foreground"
            aria-hidden
          >
            {token.symbol.slice(0, 2).toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <h1 className="m-0 truncate text-xl font-semibold tracking-tight">{token.symbol}</h1>
          <div className="truncate text-[13px] text-muted-foreground">{token.name}</div>
        </div>
      </div>
      <dl className="m-0 grid grid-cols-3 gap-x-3 gap-y-3">
        {stats.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className="m-0 truncate text-[15px] font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** Pools and parts behind the picked option. */
function OptionDetail({ option }: { option: ExitOption }) {
  if (option.slices.length <= 1 && option.parts.length <= 1) return null;
  return (
    <div className="grid gap-2 rounded-md bg-surface-2/50 px-4 py-3 text-[12px] text-muted-foreground">
      {option.slices.length > 1 && (
        <ul className="m-0 grid list-none gap-1 p-0" aria-label="Pools">
          {option.slices.map((s) => (
            <li key={s.poolAddress} className="flex justify-between gap-3">
              <span className="truncate">
                {s.poolName}
                {s.dex ? <span className="text-faint"> · {s.dex}</span> : null}
              </span>
              <span>{formatPct(s.share, 0)}</span>
            </li>
          ))}
        </ul>
      )}
      {option.parts.length > 1 && (
        <ol className="m-0 grid list-none gap-1 p-0" aria-label="Parts">
          {option.parts.map((p) => (
            <li key={p.index} className="flex justify-between gap-3">
              <span>
                Part {p.index + 1} ·{" "}
                {p.afterHours === 0 ? "now" : `after ${formatDuration(p.afterHours)}`}
              </span>
              <span>
                {formatAmount(p.tokens)} → {formatUsd(p.receiveUsd)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function ExitSkeleton() {
  return (
    <div className="grid gap-4" aria-busy aria-label="Loading">
      <Skeleton className="h-[154px] rounded-lg" />
      <Skeleton className="h-4 w-1/3" />
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-[66px] rounded-lg" />
      ))}
    </div>
  );
}
