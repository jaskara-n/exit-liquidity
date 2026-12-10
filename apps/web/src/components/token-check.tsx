"use client";

import { useEffect, useState, type FormEvent } from "react";

import { api, type SearchResult, type TokenCheck } from "@/lib/api";
import { formatPct, formatPrice, formatUsd, formatUsdCompact, shortAddress } from "@/lib/format";

import { Attribution, Card, ErrorNote, Skeleton, Stat, TokenIcon } from "./ui";
import { useApi } from "./use-api";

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
      <Attribution />
    </>
  );
}

function TokenSearch({ onSelect }: { onSelect: (mint: string) => void }) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<string | null>(null);
  const state = useApi(submitted ? `search:${submitted}` : null, () => api.search(submitted!));

  function submit(event: FormEvent) {
    event.preventDefault();
    const q = query.trim();
    if (q) setSubmitted(q);
  }

  return (
    <Card>
      <form className="row" onSubmit={submit}>
        <input
          className="input"
          placeholder="Token name, ticker or mint address"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          aria-label="Search tokens"
        />
        <button className="button" disabled={!query.trim() || state.loading}>
          {state.loading ? "…" : "Search"}
        </button>
      </form>
      {state.error && <ErrorNote message={state.error} onRetry={state.reload} />}
      {state.data && state.data.results.length === 0 && (
        <p className="muted pad">No Solana token CoinGecko tracks matches “{state.data.query}”.</p>
      )}
      {state.data && state.data.results.length > 0 && (
        <ul className="results">
          {state.data.results.map((r) => (
            <SearchRow key={r.mint} result={r} onSelect={() => onSelect(r.mint)} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function SearchRow({ result: r, onSelect }: { result: SearchResult; onSelect: () => void }) {
  return (
    <li>
      <button type="button" className="result" onClick={onSelect}>
        <TokenIcon src={r.imageUrl} symbol={r.symbol} />
        <div className="holding-main">
          <div className="holding-symbol">
            {r.symbol} <span className="faint">{r.name}</span>
          </div>
          <div className="faint small mono">{shortAddress(r.mint)}</div>
        </div>
        <div className="holding-values">
          {r.listed ? (
            <span className="pill pill-ok">✓ Listed on CoinGecko</span>
          ) : (
            <span className="pill pill-warn">Not the CoinGecko-listed one</span>
          )}
          <span className="faint small">liq. {formatUsdCompact(r.liquidityUsd)}</span>
        </div>
      </button>
    </li>
  );
}

function TokenCheckView({ mint }: { mint: string }) {
  const [amountInput, setAmountInput] = useState("1000");
  const [amount, setAmount] = useState(1_000);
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
      <Card>
        <Skeleton lines={6} />
      </Card>
    );
  }

  return (
    <>
      <Card>
        <div className="token-title">
          <TokenIcon src={data.token.imageUrl} symbol={data.token.symbol} size={44} />
          <div>
            <h1>{data.token.symbol}</h1>
            <div className="muted small">
              {data.token.name} · {formatPrice(data.token.priceUsd)}
            </div>
          </div>
        </div>
        <RealTokenBadge check={data} />
      </Card>

      <Card className="trip">
        <h2>Round trip</h2>
        <label className="field">
          <span className="label">If you put in (USD)</span>
          <input
            className="input"
            inputMode="decimal"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
          />
        </label>
        <p className="trip-sentence">
          You put in <strong>{formatUsd(data.roundTrip.amountUsd)}</strong>, selling it back returns{" "}
          <strong>{formatUsd(data.roundTrip.returnUsd)}</strong>
          {state.loading && <span className="refreshing"> …</span>}
        </p>
        <div className="row">
          <span className="muted small">Lost to price impact both ways</span>
          <span className="pill pill-bad">
            −{formatUsd(data.roundTrip.lossUsd)} ({formatPct(data.roundTrip.lossPct)})
          </span>
        </div>
        <h3 className="spaced">Safe buy size</h3>
        <div className="safe-sizes">
          {data.safeSizes.map((s) => (
            <div key={s.maxLoss} className="safe-size">
              <div className="stat-label">round trip loses ≤ {formatPct(s.maxLoss, 0)}</div>
              <div className="stat-value">{s.amountUsd > 0 ? formatUsd(s.amountUsd) : "none"}</div>
            </div>
          ))}
        </div>
        <p className="faint small">
          From CoinGecko pool liquidity and pool fees, assuming the price returns to where it was
          before you sell.
        </p>
      </Card>

      <HealthCard check={data} />
    </>
  );
}

function RealTokenBadge({ check }: { check: TokenCheck }) {
  const { realToken } = check;
  if (realToken.listed) {
    return (
      <div className="verdict verdict-ok">
        ✓ This is the {realToken.coinName ?? check.token.name} token CoinGecko lists
        {realToken.marketCapRank ? ` (market cap rank #${realToken.marketCapRank})` : ""}.
      </div>
    );
  }
  if (realToken.listedMint) {
    return (
      <div className="verdict verdict-bad">
        ⚠ CoinGecko lists {realToken.coinName} at a different address (
        {shortAddress(realToken.listedMint)}). This mint is not that token.
      </div>
    );
  }
  return (
    <div className="verdict verdict-warn">
      CoinGecko tracks this token&apos;s pools but has no coin page tying its name to this address.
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
      <h2>Token health</h2>
      <div className="stats-grid">
        <Stat label="Pool liquidity" value={formatUsdCompact(h.liquidityUsd)} />
        <Stat label="24h volume" value={formatUsdCompact(h.volume24hUsd)} />
        <Stat
          label="24h price"
          value={h.priceChange24hPct === null ? "—" : `${h.priceChange24hPct.toFixed(1)}%`}
          tone={h.priceChange24hPct === null ? "muted" : h.priceChange24hPct < 0 ? "bad" : "good"}
        />
        <Stat label="Market cap" value={formatUsdCompact(h.marketCapUsd ?? h.fdvUsd)} />
        <Stat label="Holders" value={h.holdersCount?.toLocaleString("en-US") ?? "—"} />
        <Stat label="Top 10 hold" value={top10 ? `${top10.pct.toFixed(1)}%` : "—"} />
        <Stat label="Mint authority" value={mint.text} tone={mint.tone} />
        <Stat label="Freeze authority" value={freeze.text} tone={freeze.tone} />
        <Stat label="Honeypot check" value={honeypot.text} tone={honeypot.tone} />
        <Stat
          label="24h buys / sells"
          value={t ? `${t.buys.toLocaleString()} / ${t.sells.toLocaleString()}` : "—"}
        />
        <Stat label="Oldest pool" value={ageDays === null ? "—" : `${ageDays} days`} />
        <Stat
          label="Locked liquidity"
          value={h.lockedLiquidityPct === null ? "—" : `${h.lockedLiquidityPct.toFixed(0)}%`}
        />
        <Stat label="GeckoTerminal score" value={h.gtScore === null ? "—" : h.gtScore.toFixed(0)} />
        <Stat label="Pools" value={h.poolCount} />
      </div>
      {h.holdersDistribution.length > 0 && (
        <div className="distribution" aria-label="Holder distribution">
          {h.holdersDistribution.map((b) => (
            <div key={b.key} className="dist-row">
              <span>{b.label}</span>
              <div className="bar">
                <div style={{ width: `${Math.min(100, b.pct)}%` }} />
              </div>
              <span>{b.pct.toFixed(1)}%</span>
            </div>
          ))}
        </div>
      )}
      {check.pools.length > 0 && (
        <ul className="slices">
          {check.pools.map((p) => (
            <li key={p.address}>
              <span>
                {p.name}
                {p.dex ? <span className="faint"> · {p.dex}</span> : null}
              </span>
              <span>{formatUsdCompact(p.reserveUsd)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
