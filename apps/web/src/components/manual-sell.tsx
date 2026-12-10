"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useState } from "react";

import { fromRawAmount, shareOfRaw, toRawAmount } from "@/lib/amount";
import { api, type ExitOption, type ExitOptionsResponse, type PreparedSell } from "@/lib/api";
import { formatAmount, formatPct, formatUsd } from "@/lib/format";
import { explorerTx, signAndSend } from "@/lib/sign-and-send";

import { Card } from "./ui";

const SLIPPAGES = [50, 100, 300] as const;

/**
 * Manual sell: Jupiter's live quote is the confirmed amount; the user approves the
 * sale in their own wallet. The app never signs for them.
 */
export function ManualSell({
  wallet,
  token,
  balance,
  option,
  onSold,
}: {
  wallet: string;
  token: ExitOptionsResponse["token"];
  balance: ExitOptionsResponse["balance"];
  option: ExitOption;
  onSold: () => void;
}) {
  const { signTransaction } = useWallet();
  const firstPart = option.parts[0]?.tokens ?? option.sellTokens;
  const initialRaw =
    option.kind === "dump" || option.kind === "split"
      ? balance.sellableRawAmount
      : shareOfRaw(balance.sellableRawAmount, firstPart / balance.amount);
  const [amount, setAmount] = useState(fromRawAmount(initialRaw, balance.decimals));
  const [receive, setReceive] = useState<"USDC" | "SOL">("USDC");
  const [slippageBps, setSlippageBps] = useState<number>(100);
  const [quote, setQuote] = useState<PreparedSell | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const raw = toRawAmount(amount, balance.decimals);
  const tooMuch = raw !== null && BigInt(raw) > BigInt(balance.sellableRawAmount);

  async function getQuote() {
    if (!raw) return;
    setBusy("Getting Jupiter's live quote…");
    setError(null);
    setQuote(null);
    try {
      setQuote(
        await api.prepareSell({
          wallet,
          mint: token.address,
          amountRaw: raw,
          receive,
          slippageBps,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not get a quote");
    } finally {
      setBusy(null);
    }
  }

  async function approve() {
    if (!quote || !signTransaction) return;
    setError(null);
    try {
      await signAndSend(quote.transaction, signTransaction, (status, sig) => {
        setBusy(status);
        if (sig) setSignature(sig);
      });
      setDone(true);
      onSold();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The sale did not go through");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="sell">
      <h2>Sell manually</h2>
      <p className="muted small">
        {option.kind === "over-time"
          ? `This option sells in ${option.parts.length} parts. Sell part 1 now and come back for the next ones, or let auto mode sell them.`
          : "You approve the sale in your own wallet. Nothing is sent without your approval."}
      </p>

      <label className="field">
        <span className="label">Amount of {token.symbol}</span>
        <div className="row">
          <input
            className="input"
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setQuote(null);
            }}
          />
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setAmount(fromRawAmount(balance.sellableRawAmount, balance.decimals));
              setQuote(null);
            }}
          >
            Max
          </button>
        </div>
        <span className="faint small">
          Available: {formatAmount(balance.sellableAmount)} {token.symbol}
        </span>
      </label>

      <div className="field-row">
        <div className="segmented" role="group" aria-label="Receive">
          {(["USDC", "SOL"] as const).map((r) => (
            <button
              key={r}
              type="button"
              className={receive === r ? "on" : ""}
              onClick={() => {
                setReceive(r);
                setQuote(null);
              }}
            >
              Get {r}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="Max slippage">
          {SLIPPAGES.map((s) => (
            <button
              key={s}
              type="button"
              className={slippageBps === s ? "on" : ""}
              onClick={() => {
                setSlippageBps(s);
                setQuote(null);
              }}
            >
              {s / 100}%
            </button>
          ))}
        </div>
      </div>

      {tooMuch && <p className="error small">That is more than you can sell.</p>}

      {!quote && !done && (
        <button
          className="button block"
          disabled={!raw || tooMuch || busy !== null}
          onClick={getQuote}
        >
          {busy ?? "Get live quote"}
        </button>
      )}

      {quote && !done && <QuoteReview quote={quote} />}

      {quote && !done && (
        <div className="stack">
          <button
            className="button block"
            disabled={busy !== null || !signTransaction}
            onClick={approve}
          >
            {busy ?? `Approve sale in wallet`}
          </button>
          <button className="button secondary block" disabled={busy !== null} onClick={getQuote}>
            Refresh quote
          </button>
        </div>
      )}

      {signature && (
        <p className="small">
          {done ? "Sold. " : ""}
          <a className="link" href={explorerTx(signature)} target="_blank" rel="noreferrer">
            View transaction on Solscan
          </a>
        </p>
      )}
      {error && <p className="error small">{error}</p>}
    </Card>
  );
}

function QuoteReview({ quote }: { quote: PreparedSell }) {
  const { costs } = quote;
  return (
    <div className="quote">
      <div className="quote-main">
        <div className="label">Confirmed by Jupiter&apos;s live quote</div>
        <div className="quote-amount">
          {formatAmount(quote.receive.amount)} {quote.receive.symbol}
        </div>
        <div className="muted small">
          ≈ {formatUsd(quote.jupiter.outUsd)} · at least {formatAmount(quote.receive.minAmount)}{" "}
          {quote.receive.symbol} with {quote.receive.slippageBps / 100}% max slippage
        </div>
      </div>

      {quote.warning && (
        <div className="notice" role="alert">
          ⚠ {quote.warning}
        </div>
      )}

      <dl className="kv">
        <div>
          <dt>CoinGecko estimate</dt>
          <dd>
            {formatUsd(quote.coingecko.estimateUsd)}
            {quote.differencePct !== null && (
              <span className="faint"> ({formatPct(quote.differencePct)} vs quote)</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Shown value of this amount</dt>
          <dd>{formatUsd(quote.coingecko.shownValueUsd)}</dd>
        </div>
        <div>
          <dt>Price impact (Jupiter)</dt>
          <dd>{formatPct(quote.jupiter.priceImpactPct, 2)}</dd>
        </div>
        <div>
          <dt>Solana network fee</dt>
          <dd>
            {costs.networkFeeSol.toFixed(6)} SOL
            {costs.networkFeeUsd !== null && (
              <span className="faint"> ({formatUsd(costs.networkFeeUsd)})</span>
            )}
          </dd>
        </div>
        {costs.priorityFeeSol > 0 && (
          <div>
            <dt className="faint">incl. priority fee</dt>
            <dd className="faint">{costs.priorityFeeSol.toFixed(6)} SOL</dd>
          </div>
        )}
        {costs.accountRentSol > 0 && (
          <div>
            <dt>New {quote.receive.symbol} account deposit</dt>
            <dd>
              {costs.accountRentSol.toFixed(6)} SOL
              <span className="faint"> (refundable)</span>
            </dd>
          </div>
        )}
        <div>
          <dt>Swap fees (in quote)</dt>
          <dd>{costs.swapFeesUsd === null ? "included in quote" : formatUsd(costs.swapFeesUsd)}</dd>
        </div>
        <div>
          <dt>Route</dt>
          <dd>{quote.jupiter.route.map((r) => `${r.label} ${r.percent}%`).join(" → ") || "—"}</dd>
        </div>
      </dl>
    </div>
  );
}
