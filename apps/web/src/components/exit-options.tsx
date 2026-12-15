"use client";

import { useEffect, useState } from "react";

import { api, type ExitOption, type ExitOptionsResponse } from "@/lib/api";
import {
  formatAmount,
  formatDuration,
  formatPct,
  formatPrice,
  formatSignedUsd,
  formatUsd,
  formatUsdCompact,
} from "@/lib/format";

import { explorerTx } from "@/lib/sign-and-send";

import { AutoModeSection } from "./auto-mode";
import { ExitLineCard } from "./exit-line";
import { ManualSell } from "./manual-sell";

const SOL_MINT = "So11111111111111111111111111111111111111112";
import { Attribution, Card, ErrorNote, Skeleton, Stat, TokenIcon } from "./ui";
import { useApi } from "./use-api";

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

  if (state.error && !state.data) return <ErrorNote message={state.error} onRetry={state.reload} />;
  if (!state.data) {
    return (
      <Card>
        <Skeleton lines={6} />
      </Card>
    );
  }

  const { token, balance, analysis } = state.data;
  const all = analysis ? [analysis.dumpNow, ...analysis.options] : [];
  const selected = all.find((o) => o.id === selectedId) ?? null;

  return (
    <>
      <TokenHeader data={state.data} />

      {balance.frozen && (
        <div className="notice">
          Part of this balance sits in a frozen token account. The token&apos;s freeze authority has
          blocked it, so it cannot be sold.
        </div>
      )}

      {sales.length > 0 && (
        <Card className="sold">
          <h2>Sold</h2>
          <ul className="slices">
            {sales.map((sig, i) => (
              <li key={sig}>
                <span>Sale {i + 1}</span>
                <a className="link" href={explorerTx(sig)} target="_blank" rel="noreferrer">
                  View on Solscan
                </a>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {balance.sellableAmount <= 0 ? (
        <Card>
          <h2>{balance.amount > 0 ? "Nothing you can sell" : "Nothing left to sell"}</h2>
          <p className="muted">
            {balance.amount > 0
              ? token.address === SOL_MINT
                ? "What is left is needed for network fees and account deposits."
                : "Your whole balance is in frozen token accounts."
              : `This wallet holds no ${token.symbol}.`}
          </p>
        </Card>
      ) : !analysis ? (
        <Card>
          <h2>No way out right now</h2>
          <p className="muted">
            CoinGecko lists no pool with liquidity for {token.symbol}, so there is nothing to sell
            into.
          </p>
        </Card>
      ) : (
        <>
          <div className="section-title">
            <h2>Exit options</h2>
            <span className="muted small">Estimates from CoinGecko pool data · you choose</span>
          </div>
          <div className="options" role="radiogroup" aria-label="Exit options">
            {all.map((option) => (
              <OptionCard
                key={option.id}
                option={option}
                selected={option.id === selectedId}
                onSelect={() => setSelectedId(option.id)}
              />
            ))}
          </div>

          {selected && (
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
          )}
        </>
      )}
      <ExitLineCard wallet={wallet} mint={mint} />
      <div id="auto-exit" className="scroll-mt-20">
        <AutoModeSection wallet={wallet} token={token} balance={balance} />
      </div>
      <Attribution />
    </>
  );
}

function TokenHeader({ data }: { data: ExitOptionsResponse }) {
  const { token, balance, analysis } = data;
  return (
    <Card>
      <div className="token-title">
        <TokenIcon src={token.imageUrl} symbol={token.symbol} size={44} />
        <div>
          <h1>{token.symbol}</h1>
          <div className="muted small">{token.name}</div>
        </div>
      </div>
      <div className="stats-grid">
        <Stat label="You hold" value={formatAmount(balance.amount)} />
        <Stat label="Shown value" value={formatUsd(analysis?.shownValueUsd ?? 0)} />
        <Stat label="Price" value={formatPrice(token.priceUsd)} />
        <Stat label="Pool liquidity" value={formatUsdCompact(token.liquidityUsd)} />
        <Stat label="24h volume" value={formatUsdCompact(token.volume24hUsd)} />
        <Stat label="Pools used" value={analysis?.poolsUsed ?? 0} />
      </div>
    </Card>
  );
}

function OptionCard({
  option,
  selected,
  onSelect,
}: {
  option: ExitOption;
  selected: boolean;
  onSelect: () => void;
}) {
  const isDump = option.kind === "dump";
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={`option ${selected ? "selected" : ""} ${isDump ? "option-dump" : ""}`}
      onClick={onSelect}
    >
      <div className="option-top">
        <div className="option-title">{option.title}</div>
        <div className="option-amount">{formatUsd(option.receiveUsd)}</div>
      </div>
      <div className="option-summary">{option.summary}</div>
      <div className="option-meta">
        {isDump ? (
          <span className="pill pill-neutral">baseline</span>
        ) : (
          <span className={`pill ${option.vsDumpUsd >= 0 ? "pill-ok" : "pill-bad"}`}>
            {formatSignedUsd(option.vsDumpUsd)} vs dump now
          </span>
        )}
        {option.kind === "slice" && (
          <span className="pill pill-neutral">sells {formatAmount(option.sellTokens)} tokens</span>
        )}
        {option.durationHours > 0 && (
          <span className="pill pill-neutral">over {formatDuration(option.durationHours)}</span>
        )}
        {option.slices.length > 1 && (
          <span className="pill pill-neutral">{option.slices.length} pools</span>
        )}
      </div>
      {selected && option.slices.length > 1 && (
        <ul className="slices">
          {option.slices.map((s) => (
            <li key={s.poolAddress}>
              <span>
                {s.poolName}
                {s.dex ? <span className="faint"> · {s.dex}</span> : null}
              </span>
              <span>{formatPct(s.share, 0)}</span>
            </li>
          ))}
        </ul>
      )}
      {selected && option.parts.length > 1 && (
        <ol className="parts">
          {option.parts.map((p) => (
            <li key={p.index}>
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
    </button>
  );
}
