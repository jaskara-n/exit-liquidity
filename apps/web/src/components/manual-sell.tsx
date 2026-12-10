"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useEffect, useRef, useState } from "react";

import { fromRawAmount, shareOfRaw, toRawAmount } from "@/lib/amount";
import { api, type ExitOption, type ExitOptionsResponse, type PreparedSell } from "@/lib/api";
import { formatAmount, formatPct, formatUsd } from "@/lib/format";
import { explorerTx, SaleExpiredError, signAndSend } from "@/lib/sign-and-send";

import { Card } from "./ui";

const SLIPPAGES = [50, 100, 300] as const;
/** Jupiter's transaction carries a blockhash valid for about a minute; ask for a fresh quote sooner. */
const QUOTE_LIFETIME_MS = 45_000;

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
  onSold: (signature: string) => void;
}) {
  const { signTransaction } = useWallet();
  const firstPart = option.parts[0]?.tokens ?? option.sellTokens;
  const initialRaw =
    option.kind === "dump" || option.kind === "split"
      ? balance.sellableRawAmount
      : shareOfRaw(balance.sellableRawAmount, firstPart / balance.sellableAmount);
  const [amount, setAmount] = useState(fromRawAmount(initialRaw, balance.decimals));
  const [receive, setReceive] = useState<"USDC" | "SOL">("USDC");
  const [slippageBps, setSlippageBps] = useState<number>(100);
  const [quote, setQuote] = useState<{ data: PreparedSell; at: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Each quote request gets a number; a response that arrives after a newer request is dropped.
  const requestId = useRef(0);

  const raw = toRawAmount(amount, balance.decimals);
  const tooMuch = raw !== null && BigInt(raw) > BigInt(balance.sellableRawAmount);
  const expired = quote !== null && now - quote.at > QUOTE_LIFETIME_MS;

  useEffect(() => {
    if (!quote) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [quote]);

  function invalidate() {
    requestId.current++;
    setQuote(null);
  }

  async function getQuote() {
    if (!raw) return;
    const id = ++requestId.current;
    setBusy("Getting Jupiter's live quote…");
    setError(null);
    setQuote(null);
    try {
      const data = await api.prepareSell({
        wallet,
        mint: token.address,
        amountRaw: raw,
        receive,
        slippageBps,
      });
      if (id !== requestId.current) return;
      setQuote({ data, at: Date.now() });
      setNow(Date.now());
    } catch (e) {
      if (id === requestId.current) {
        setError(e instanceof Error ? e.message : "Could not get a quote");
      }
    } finally {
      if (id === requestId.current) setBusy(null);
    }
  }

  async function approve() {
    if (!quote || expired || !signTransaction) return;
    setError(null);
    try {
      const sig = await signAndSend(
        quote.data.transaction,
        quote.data.lastValidBlockHeight,
        signTransaction,
        (status, s) => {
          setBusy(status);
          if (s) setSignature(s);
        },
      );
      onSold(sig);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The sale did not go through");
      if (e instanceof SaleExpiredError) invalidate();
    } finally {
      setBusy(null);
    }
  }

  const locked = busy !== null;

  return (
    <Card className="sell">
      <h2>Sell manually</h2>
      <p className="muted small">
        {option.kind === "over-time"
          ? `This option sells in ${option.parts.length} parts. Sell part 1 now and come back for the next ones, or let auto mode sell them.`
          : "Jupiter routes the sale across pools itself; its quote below shows the route. You approve it in your own wallet."}
      </p>

      <label className="field">
        <span className="label">Amount of {token.symbol}</span>
        <div className="row">
          <input
            className="input"
            inputMode="decimal"
            value={amount}
            disabled={locked}
            onChange={(e) => {
              setAmount(e.target.value);
              invalidate();
            }}
          />
          <button
            type="button"
            className="button secondary"
            disabled={locked}
            onClick={() => {
              setAmount(fromRawAmount(balance.sellableRawAmount, balance.decimals));
              invalidate();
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
              disabled={locked}
              onClick={() => {
                setReceive(r);
                invalidate();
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
              disabled={locked}
              onClick={() => {
                setSlippageBps(s);
                invalidate();
              }}
            >
              {s / 100}%
            </button>
          ))}
        </div>
      </div>

      {raw === null && amount.trim() !== "" && (
        <p className="error small">Enter an amount like 12.5</p>
      )}
      {tooMuch && <p className="error small">That is more than you can sell.</p>}

      {!quote && (
        <button className="button block" disabled={!raw || tooMuch || locked} onClick={getQuote}>
          {busy ?? "Get live quote"}
        </button>
      )}

      {quote && <QuoteReview quote={quote.data} />}

      {quote && (
        <div className="stack">
          {!signTransaction && (
            <p className="error small">
              This wallet can&apos;t sign transactions for apps. Connect another wallet to sell.
            </p>
          )}
          {expired ? (
            <p className="notice small">
              This quote is over {QUOTE_LIFETIME_MS / 1000} seconds old. Prices move fast in thin
              pools: get a fresh one before approving.
            </p>
          ) : (
            <button
              className="button block"
              disabled={locked || !signTransaction}
              onClick={approve}
            >
              {busy ??
                `Approve selling ${formatAmount(quote.data.sell.amount)} ${quote.data.sell.symbol}`}
            </button>
          )}
          <button className="button secondary block" disabled={locked} onClick={getQuote}>
            {expired ? "Get a fresh quote" : "Refresh quote"}
          </button>
        </div>
      )}

      {signature && busy && (
        <p className="small">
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
