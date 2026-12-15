"use client";

import { motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Info, Search } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";

import { api, type SearchResult, type TokenCheck } from "@/lib/api";
import { formatPct, formatPrice, formatUsd, formatUsdCompact, shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { ErrorNote, TokenAvatar } from "./real-value";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Badge, Input, Skeleton } from "./ui/misc";
import { useApi } from "./use-api";

const SPRING = { type: "spring", stiffness: 380, damping: 32 } as const;

export function CheckScreen({
  mint,
  onSelect,
}: {
  mint: string | null;
  onSelect: (mint: string | null) => void;
}) {
  return (
    <>
      <TokenSearch onSelect={onSelect} />
      {mint && <TokenCheckView key={mint} mint={mint} />}
      <CoinGeckoAttribution />
    </>
  );
}

function TokenSearch({ onSelect }: { onSelect: (mint: string) => void }) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const state = useApi(submitted ? `search:${submitted}` : null, () => api.search(submitted!));
  const inputId = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    const q = query.trim();
    if (q) setSubmitted(q);
  }

  return (
    <Card>
      <CardContent className="grid gap-4">
        <form className="flex gap-2" onSubmit={submit}>
          <label htmlFor={inputId} className="sr-only">
            Search tokens
          </label>
          <Input
            id={inputId}
            placeholder="Token name, ticker or mint address"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
          <Button type="submit" size="lg" disabled={!query.trim() || state.loading}>
            <Search aria-hidden />
            {state.loading ? "Searching…" : "Search"}
          </Button>
        </form>
        {state.error && <ErrorNote message={state.error} onRetry={state.reload} />}
        {state.data && state.data.results.length === 0 && (
          <p className="m-0 text-sm text-muted-foreground">
            No Solana token CoinGecko tracks matches “{state.data.query}”.
          </p>
        )}
        {state.data && state.data.results.length > 0 && (
          <ul className="m-0 grid list-none gap-2 p-0">
            {state.data.results.map((r, i) => (
              <SearchRow key={r.mint} result={r} index={i} onSelect={() => onSelect(r.mint)} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function SearchRow({
  result: r,
  index,
  onSelect,
}: {
  result: SearchResult;
  index: number;
  onSelect: () => void;
}) {
  return (
    <motion.li
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING, delay: Math.min(index, 8) * 0.03 }}
    >
      <button
        type="button"
        onClick={onSelect}
        className="flex w-full cursor-pointer items-center gap-3 rounded-md bg-surface px-3 py-3 text-left transition-colors hover:bg-surface-2"
      >
        <TokenAvatar src={r.imageUrl} symbol={r.symbol} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold">
            {r.symbol} <span className="font-normal text-faint">{r.name}</span>
          </div>
          <div className="font-mono text-[12px] text-faint">{shortAddress(r.mint)}</div>
        </div>
        <div className="grid shrink-0 justify-items-end gap-1">
          {r.listed ? (
            <Badge variant="good">
              <CheckCircle2 aria-hidden />
              Listed on CoinGecko
            </Badge>
          ) : (
            <Badge className="bg-warn/15 text-warn">Not the CoinGecko-listed one</Badge>
          )}
          <span className="text-[12px] text-faint">liq. {formatUsdCompact(r.liquidityUsd)}</span>
        </div>
      </button>
    </motion.li>
  );
}

function StatTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  tone?: "good" | "bad" | "muted";
}) {
  return (
    <div className="grid gap-0.5 rounded-md bg-surface px-3 py-2.5">
      <div className="text-[12px] text-faint">{label}</div>
      <div
        className={cn(
          "text-[15px] font-semibold",
          tone === "good" && "text-good",
          tone === "bad" && "text-bad",
          tone === "muted" && "text-muted-foreground",
        )}
      >
        {value}
      </div>
    </div>
  );
}

function TokenCheckView({ mint }: { mint: string }) {
  const [amountInput, setAmountInput] = useState("1000");
  const [amount, setAmount] = useState(1_000);
  const amountId = useId();
  useEffect(() => {
    const value = Number(amountInput.replace(/,/g, ""));
    if (!Number.isFinite(value) || value <= 0) return;
    const timer = setTimeout(() => setAmount(value), 400);
    return () => clearTimeout(timer);
  }, [amountInput]);

  const state = useApi(`check:${mint}:${amount}`, () => api.check(mint, amount));
  const data = state.data;

  if (state.error && !data) return <ErrorNote message={state.error} onRetry={state.reload} />;
  if (!data) {
    return (
      <div aria-busy="true" aria-label="Loading" className="grid gap-4">
        <Skeleton className="h-[132px] w-full rounded-lg" />
        <Skeleton className="h-[400px] w-full rounded-lg" />
        <Skeleton className="h-[480px] w-full rounded-lg" />
      </div>
    );
  }

  return (
    <>
      <Card>
        <CardContent className="grid gap-4">
          <div className="flex items-center gap-3">
            <TokenAvatar src={data.token.imageUrl} symbol={data.token.symbol} size={44} />
            <div className="min-w-0">
              <h1 className="m-0 truncate text-xl font-semibold tracking-tight">
                {data.token.symbol}
              </h1>
              <div className="text-[13px] text-muted-foreground">
                {data.token.name} · {formatPrice(data.token.priceUsd)}
              </div>
            </div>
          </div>
          <RealTokenBadge check={data} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Round trip</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-1.5">
            <label htmlFor={amountId} className="text-[13px] font-medium text-muted-foreground">
              If you put in (USD)
            </label>
            <Input
              id={amountId}
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
            />
          </div>
          <p className="m-0 text-[15px]" aria-live="polite">
            You put in <strong>{formatUsd(data.roundTrip.amountUsd)}</strong>, selling it back
            returns <strong>{formatUsd(data.roundTrip.returnUsd)}</strong>
            {state.loading && <span className="text-faint"> …</span>}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] text-muted-foreground">
              Lost to price impact both ways
            </span>
            <Badge variant="bad">
              −{formatUsd(data.roundTrip.lossUsd)} ({formatPct(data.roundTrip.lossPct)})
            </Badge>
          </div>
          <div className="grid gap-2">
            <h3 className="m-0 text-[15px] font-semibold tracking-tight">Safe buy size</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {data.safeSizes.map((s) => (
                <StatTile
                  key={s.maxLoss}
                  label={`round trip loses ≤ ${formatPct(s.maxLoss, 0)}`}
                  value={s.amountUsd > 0 ? formatUsd(s.amountUsd) : "none"}
                />
              ))}
            </div>
          </div>
          <p className="m-0 text-[13px] text-faint">
            From CoinGecko pool liquidity and pool fees, assuming the price returns to where it was
            before you sell.
          </p>
        </CardContent>
      </Card>

      <HealthCard check={data} />
    </>
  );
}

function RealTokenBadge({ check }: { check: TokenCheck }) {
  const { realToken } = check;
  const base =
    "flex items-start gap-2 rounded-md px-3 py-2.5 text-[13px] [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0";
  if (realToken.listed) {
    return (
      <div className={cn(base, "bg-good/10 text-good")}>
        <CheckCircle2 aria-hidden />
        <span>
          This is the {realToken.coinName ?? check.token.name} token CoinGecko lists
          {realToken.marketCapRank ? ` (market cap rank #${realToken.marketCapRank})` : ""}.
        </span>
      </div>
    );
  }
  if (realToken.listedMint) {
    return (
      <div className={cn(base, "bg-bad/10 text-bad")} role="alert">
        <AlertTriangle aria-hidden />
        <span>
          CoinGecko lists {realToken.coinName} at a different address (
          {shortAddress(realToken.listedMint)}). This mint is not that token.
        </span>
      </div>
    );
  }
  return (
    <div className={cn(base, "bg-warn/10 text-warn")}>
      <Info aria-hidden />
      <span>
        CoinGecko tracks this token&apos;s pools but has no coin page tying its name to this
        address.
      </span>
    </div>
  );
}

function yesNo(value: boolean | null, yes: string, no: string) {
  if (value === null) return { text: "unknown", tone: "muted" as const };
  return value ? { text: yes, tone: "bad" as const } : { text: no, tone: "good" as const };
}

function HealthCard({ check }: { check: TokenCheck }) {
  const h = check.health;
  const mint = yesNo(h.mintable, "can still mint", "renounced");
  const freeze = yesNo(h.freezable, "can freeze", "renounced");
  const honeypot = yesNo(h.isHoneypot, "flagged", "not flagged");
  const top10 = h.holdersDistribution.find((b) => b.key === "top_10");
  const ageDays = h.oldestPoolCreatedAt
    ? Math.floor((Date.now() - new Date(h.oldestPoolCreatedAt).getTime()) / 86_400_000)
    : null;
  const t = h.transactions24h;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Token health</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <StatTile label="Pool liquidity" value={formatUsdCompact(h.liquidityUsd)} />
          <StatTile label="24h volume" value={formatUsdCompact(h.volume24hUsd)} />
          <StatTile
            label="24h price"
            value={h.priceChange24hPct === null ? "—" : `${h.priceChange24hPct.toFixed(1)}%`}
            tone={h.priceChange24hPct === null ? "muted" : h.priceChange24hPct < 0 ? "bad" : "good"}
          />
          <StatTile label="Market cap" value={formatUsdCompact(h.marketCapUsd ?? h.fdvUsd)} />
          <StatTile label="Holders" value={h.holdersCount?.toLocaleString("en-US") ?? "—"} />
          <StatTile label="Top 10 hold" value={top10 ? `${top10.pct.toFixed(1)}%` : "—"} />
          <StatTile label="Mint authority" value={mint.text} tone={mint.tone} />
          <StatTile label="Freeze authority" value={freeze.text} tone={freeze.tone} />
          <StatTile label="Honeypot check" value={honeypot.text} tone={honeypot.tone} />
          <StatTile
            label="24h buys / sells"
            value={t ? `${t.buys.toLocaleString()} / ${t.sells.toLocaleString()}` : "—"}
          />
          <StatTile label="Oldest pool" value={ageDays === null ? "—" : `${ageDays} days`} />
          <StatTile
            label="Locked liquidity"
            value={h.lockedLiquidityPct === null ? "—" : `${h.lockedLiquidityPct.toFixed(0)}%`}
          />
          <StatTile
            label="GeckoTerminal score"
            value={h.gtScore === null ? "—" : h.gtScore.toFixed(0)}
          />
          <StatTile label="Pools" value={h.poolCount} />
        </div>
        {h.holdersDistribution.length > 0 && (
          <div className="grid gap-2" role="group" aria-label="Holder distribution">
            {h.holdersDistribution.map((b) => (
              <div
                key={b.key}
                className="grid grid-cols-[6rem_1fr_3.5rem] items-center gap-3 text-[13px]"
              >
                <span className="text-muted-foreground">{b.label}</span>
                <div className="h-2 overflow-hidden rounded-full bg-surface-3">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${Math.min(100, b.pct)}%` }}
                  />
                </div>
                <span className="text-right">{b.pct.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        )}
        {check.pools.length > 0 && (
          <ul className="m-0 list-none divide-y divide-border p-0">
            {check.pools.map((p) => (
              <li
                key={p.address}
                className="flex items-center justify-between gap-3 py-2 text-[13px]"
              >
                <span className="min-w-0 truncate">
                  {p.name}
                  {p.dex ? <span className="text-faint"> · {p.dex}</span> : null}
                </span>
                <span className="shrink-0">{formatUsdCompact(p.reserveUsd)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
