"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";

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
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { PnlCard, RiskCard } from "./holding-insights";
import {
  ErrorNote,
  PageHead,
  RealValueBody,
  RealValueSkeleton,
  SectionTitle,
  TokenAvatar,
} from "./real-value";
import { ReportBody } from "./report-card";
import { ShareCard } from "./share-card";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Badge, Input, Skeleton } from "./ui/misc";
import { useApi } from "./use-api";

const SPRING = { type: "spring", stiffness: 380, damping: 32 } as const;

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
  const inputId = useId();
  const errorId = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    const v = value.trim();
    if (!isBase58Address(v)) return setInvalid(true);
    router.push(`${basePath}/${v}`);
  }

  return (
    <form onSubmit={submit} className="grid gap-2">
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <div className="flex gap-2">
        <Input
          id={inputId}
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
          }}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
        />
        <Button type="submit" size="lg" disabled={!value.trim()}>
          {button}
        </Button>
      </div>
      {invalid && (
        <p id={errorId} className="m-0 text-[13px] text-bad" role="alert">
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
        <CardHeader>
          <CardTitle>Look up a wallet</CardTitle>
          <CardDescription>Any public wallet&apos;s shown value vs if sold now.</CardDescription>
        </CardHeader>
        <CardContent>
          <AddressForm
            label="Wallet address"
            placeholder="Wallet address"
            button="Look up"
            basePath="/explore"
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Backtest a token</CardTitle>
          <CardDescription>
            Replay the token&apos;s past dumps against a few ways of selling.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AddressForm
            label="Token mint address"
            placeholder="Token mint address"
            button="Backtest"
            basePath="/explore/backtest"
          />
        </CardContent>
      </Card>
      <WorstExitsList />
      <CoinGeckoAttribution />
    </>
  );
}

function WorstExitsList() {
  const state = useApi("worst-exits", () => api.worstExits(), 300_000);
  return (
    <>
      <SectionTitle>Worst exits right now</SectionTitle>
      {state.error && !state.data ? (
        <ErrorNote message={state.error} onRetry={state.reload} />
      ) : !state.data ? (
        <Skeleton aria-busy="true" aria-label="Loading" className="h-[420px] w-full rounded-lg" />
      ) : (
        <Card className="overflow-hidden">
          {state.data.tokens.length === 0 && (
            <p className="m-0 p-5 text-sm text-muted-foreground">No tokens to show right now.</p>
          )}
          <ul className="m-0 list-none p-0">
            {state.data.tokens.map((t, i) => (
              <WorstExitRow key={t.mint} token={t} index={i} />
            ))}
          </ul>
          <p className="m-0 border-t border-border px-5 py-3 text-[13px] text-muted-foreground">
            Estimated from each token&apos;s pool liquidity. Updated{" "}
            {new Date(state.data.generatedAt).toLocaleTimeString()}.
          </p>
        </Card>
      )}
    </>
  );
}

function WorstExitRow({ token: t, index }: { token: WorstExitToken; index: number }) {
  return (
    <motion.li
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING, delay: Math.min(index, 8) * 0.03 }}
      className="flex items-start gap-3 border-t border-border px-5 py-4 first:border-t-0"
    >
      <TokenAvatar src={t.imageUrl} symbol={t.symbol} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-semibold">
          {t.symbol} <span className="font-normal text-faint">{t.name}</span>
        </div>
        <div className="text-[13px] text-faint">
          Liquidity {formatUsdCompact(t.liquidityUsd)} · {t.poolCount}{" "}
          {t.poolCount === 1 ? "pool" : "pools"} · 24h {formatChangePct(t.priceChange24hPct)}
        </div>
        <ul className="m-0 mt-2 grid list-none gap-0.5 p-0">
          {t.exits.map((e) => (
            <li
              key={e.sizeUsd}
              className={cn("text-[13px]", e.lossPct >= 0.2 ? "text-bad" : "text-muted-foreground")}
            >
              {exitSummary(e)}
            </li>
          ))}
        </ul>
      </div>
      <Button asChild variant="secondary" size="sm">
        <Link href={`/explore/backtest/${t.mint}`}>Backtest</Link>
      </Button>
    </motion.li>
  );
}

/* ---------------- /explore/[address] ---------------- */

export function WalletExplore({ address }: { address: string }) {
  const value = useApi(`explore-value:${address}`, () => api.realValue(address), 60_000);
  const insights = useApi(`explore-insights:${address}`, () => api.insights(address), 120_000);
  const report = useApi(`explore-report:${address}`, () => api.reportCard(address));

  return (
    <>
      <PageHead title="Wallet">
        <p className="m-0 font-mono text-[13px] break-all text-muted-foreground">{address}</p>
        <p className="m-0 text-[13px] text-muted-foreground">Read-only view of a public wallet.</p>
      </PageHead>

      {value.error && !value.data ? (
        <ErrorNote message={value.error} onRetry={value.reload} />
      ) : !value.data ? (
        <RealValueSkeleton />
      ) : (
        <>
          <RealValueBody value={value.data} linkToExit={false} refreshing={value.loading} />
          <ShareCard build={(url) => walletCard(address, value.data!, report.data, url)} />
        </>
      )}

      <SectionTitle>Insights</SectionTitle>
      {insights.error && !insights.data ? (
        <ErrorNote message={insights.error} onRetry={insights.reload} />
      ) : !insights.data ? (
        <Skeleton aria-busy="true" aria-label="Loading" className="h-[300px] w-full rounded-lg" />
      ) : (
        <>
          <RiskCard risk={insights.data.risk} />
          <PnlCard pnl={insights.data.pnl} />
        </>
      )}

      <SectionTitle>Report card</SectionTitle>
      {report.error && !report.data ? (
        <ErrorNote message={report.error} onRetry={report.reload} />
      ) : !report.data ? (
        <Skeleton aria-busy="true" aria-label="Loading" className="h-[360px] w-full rounded-lg" />
      ) : (
        <ReportBody report={report.data} />
      )}
      <CoinGeckoAttribution />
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
      <div aria-busy="true" aria-label="Loading" className="grid gap-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-[120px] w-full rounded-lg" />
        <Skeleton className="h-[300px] w-full rounded-lg" />
      </div>
    );
  }
  return <BacktestBody backtest={state.data} />;
}

function BacktestBody({ backtest: b }: { backtest: Backtest }) {
  return (
    <>
      <PageHead title={b.symbol ? `${b.symbol} backtest` : "Backtest"}>
        <p className="m-0 font-mono text-[13px] break-all text-muted-foreground">{b.mint}</p>
        {b.pool && (
          <p className="m-0 text-[13px] text-muted-foreground">
            Pool {b.pool.name} ({shortAddress(b.pool.address)})
          </p>
        )}
      </PageHead>
      <Card>
        <CardContent className="grid gap-1">
          <p className="m-0 text-[13px] text-muted-foreground">{b.note}</p>
          {b.from && b.to && (
            <p className="m-0 text-[13px] text-muted-foreground">
              {formatWhen(b.from)} to {formatWhen(b.to)} · position {formatUsd(b.positionUsd)}
            </p>
          )}
        </CardContent>
      </Card>
      {!b.available ? (
        <Card>
          <CardHeader>
            <CardTitle>Backtest unavailable</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="m-0 text-sm text-muted-foreground">
              {b.reason ?? "No backtest could be built for this token."}
            </p>
          </CardContent>
        </Card>
      ) : b.dumps.length === 0 ? (
        <Card>
          <CardContent>
            <p className="m-0 text-sm text-muted-foreground">No dumps found in this period.</p>
          </CardContent>
        </Card>
      ) : (
        b.dumps.map((d) => <DumpCard key={d.start} dump={d} backtest={b} />)
      )}
      <CoinGeckoAttribution />
    </>
  );
}

function DumpCard({ dump: d, backtest: b }: { dump: BacktestDump; backtest: Backtest }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>Dump of {formatPct(d.dropPct)}</CardTitle>
          <Badge variant="bad">−{formatPct(d.dropPct)}</Badge>
        </div>
        <CardDescription>
          Peak {formatPrice(d.peakPrice)} at {formatWhen(d.peakAt)} → trough{" "}
          {formatPrice(d.troughPrice)} at {formatWhen(d.troughAt)}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="text-[12px] text-faint">
                <th className="py-2 pr-3 font-medium">Strategy</th>
                <th className="py-2 pr-3 font-medium">Returns</th>
                <th className="py-2 pr-3 font-medium">Loss</th>
                <th className="py-2 font-medium">Sold at</th>
              </tr>
            </thead>
            <tbody>
              {d.strategies.map((s) => (
                <tr key={s.key} className="border-t border-border align-top">
                  <td className="py-2.5 pr-3 font-medium">{s.label}</td>
                  <td className="py-2.5 pr-3">{formatUsd(s.returnsUsd)}</td>
                  <td
                    className={cn(
                      "py-2.5 pr-3",
                      s.lossPct > 0 ? "text-bad" : s.lossPct < 0 ? "text-good" : "",
                    )}
                  >
                    {formatLoss(s.lossPct)}
                  </td>
                  <td className="py-2.5 text-muted-foreground">
                    {s.soldAt.length === 0 ? "—" : s.soldAt.map(formatWhen).join(", ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ShareCard build={(url) => dumpCard(b.symbol, b.mint, d, b.positionUsd, url)} />
      </CardContent>
    </Card>
  );
}
