"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ExternalLink, RefreshCw, ShieldCheck, Wallet } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { fromRawAmount, shareOfRaw, toRawAmount } from "@/lib/amount";
import { api, type ExitOption, type ExitOptionsResponse, type PreparedSell } from "@/lib/api";
import { SOLANA_NETWORK } from "@/lib/config";
import { formatAmount, formatPct, formatUsd, shortAddress } from "@/lib/format";
import { networkLabel } from "@/lib/network";
import { explorerTx, SaleExpiredError, signAndSend } from "@/lib/sign-and-send";
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Input } from "./ui/misc";

const SLIPPAGES = [50, 100, 300] as const;
/** Jupiter's transaction carries a blockhash valid for about a minute; ask for a fresh quote sooner. */
const QUOTE_LIFETIME_MS = 45_000;
const CLUSTER = networkLabel(SOLANA_NETWORK);

/**
 * Sell confirm: Jupiter's live quote is the confirmed amount; the user approves the
 * sale in their own wallet. The app never signs for them. This is the one place
 * the app asks to connect a wallet — reading balances and quotes needs none.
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
  const { publicKey, signTransaction } = useWallet();
  const { setVisible } = useWalletModal();
  const connected = publicKey?.toBase58() ?? null;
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
  const amountId = useId();
  const amountHelpId = useId();

  const raw = toRawAmount(amount, balance.decimals);
  const tooMuch = raw !== null && BigInt(raw) > BigInt(balance.sellableRawAmount);
  const expired = quote !== null && now - quote.at > QUOTE_LIFETIME_MS;
  const secondsLeft = quote
    ? Math.max(0, Math.ceil((QUOTE_LIFETIME_MS - (now - quote.at)) / 1000))
    : 0;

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
  const wrongWallet = connected !== null && connected !== wallet;

  return (
    <Card className="grid gap-5 p-5" aria-labelledby={`${amountId}-title`}>
      <div className="grid gap-1">
        <h2 id={`${amountId}-title`} className="m-0 text-lg font-semibold tracking-tight">
          Confirm sale
        </h2>
        <p className="m-0 text-[13px] text-muted-foreground">
          {option.kind === "over-time"
            ? `This option sells in ${option.parts.length} parts. Sell part 1 now and come back for the next ones, or let auto exit sell them.`
            : "Jupiter routes the sale across pools itself; its quote below shows the route. You approve it in your own wallet."}
        </p>
      </div>

      <div className="grid gap-2">
        <label htmlFor={amountId} className="text-[13px] font-medium text-muted-foreground">
          Amount of {token.symbol}
        </label>
        <div className="flex gap-2">
          <Input
            id={amountId}
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            disabled={locked}
            aria-describedby={amountHelpId}
            aria-invalid={(raw === null && amount.trim() !== "") || tooMuch}
            className="text-[17px] font-semibold"
            onChange={(e) => {
              setAmount(e.target.value);
              invalidate();
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={locked}
            onClick={() => {
              setAmount(fromRawAmount(balance.sellableRawAmount, balance.decimals));
              invalidate();
            }}
          >
            Max
          </Button>
        </div>
        <span id={amountHelpId} className="text-[12px] text-faint">
          Available: {formatAmount(balance.sellableAmount)} {token.symbol}
        </span>
        {raw === null && amount.trim() !== "" && (
          <p className="m-0 text-[13px] text-bad" role="alert">
            Enter an amount like 12.5
          </p>
        )}
        {tooMuch && (
          <p className="m-0 text-[13px] text-bad" role="alert">
            That is more than you can sell.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Segmented
          label="Receive"
          value={receive}
          options={(["USDC", "SOL"] as const).map((r) => ({ value: r, label: `Get ${r}` }))}
          disabled={locked}
          onChange={(r) => {
            setReceive(r);
            invalidate();
          }}
        />
        <Segmented
          label="Max slippage"
          value={slippageBps}
          options={SLIPPAGES.map((s) => ({ value: s, label: `${s / 100}%` }))}
          disabled={locked}
          onChange={(s) => {
            setSlippageBps(s);
            invalidate();
          }}
        />
      </div>

      {!quote && (
        <Button size="lg" disabled={!raw || tooMuch || locked} onClick={getQuote}>
          {busy ?? "Get live quote"}
        </Button>
      )}

      <AnimatePresence initial={false}>
        {quote && (
          <motion.div
            key="quote"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            className="grid gap-4"
          >
            <QuoteReview quote={quote.data} />

            {expired ? (
              <p
                className="m-0 rounded-md border border-warn/30 bg-warn/10 px-4 py-3 text-[13px] text-warn"
                role="status"
              >
                This quote is over {QUOTE_LIFETIME_MS / 1000} seconds old. Prices move fast in thin
                pools: get a fresh one before approving.
              </p>
            ) : connected === null ? (
              <div className="grid gap-2">
                <Button size="lg" onClick={() => setVisible(true)}>
                  <Wallet aria-hidden />
                  Connect wallet to approve
                </Button>
                <p className="m-0 text-center text-[12px] text-muted-foreground">
                  Connect {shortAddress(wallet)} to sign this sale. Nothing is sent until you
                  approve it in your wallet.
                </p>
              </div>
            ) : wrongWallet ? (
              <div className="grid gap-2">
                <p className="m-0 text-[13px] text-bad" role="alert">
                  You are connected as {shortAddress(connected)}, but these tokens are in{" "}
                  {shortAddress(wallet)}. Switch to that wallet to sell.
                </p>
                <Button size="lg" variant="secondary" onClick={() => setVisible(true)}>
                  <Wallet aria-hidden />
                  Switch wallet
                </Button>
              </div>
            ) : !signTransaction ? (
              <p className="m-0 text-[13px] text-bad" role="alert">
                This wallet can&apos;t sign transactions for apps. Connect another wallet to sell.
              </p>
            ) : (
              <div className="grid gap-2">
                <Button size="lg" disabled={locked} onClick={approve}>
                  <ShieldCheck aria-hidden />
                  {busy ??
                    `Approve selling ${formatAmount(quote.data.sell.amount)} ${quote.data.sell.symbol}`}
                </Button>
                <p className="m-0 text-center text-[12px] text-muted-foreground">
                  You approve this in your own wallet, on Solana {CLUSTER}. The app never signs for
                  you.
                </p>
              </div>
            )}

            <Button variant="ghost" disabled={locked} onClick={getQuote}>
              <RefreshCw aria-hidden />
              {expired ? "Get a fresh quote" : `Refresh quote · ${secondsLeft}s left`}
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {signature && busy && (
        <a
          className="inline-flex items-center gap-1 text-[13px] text-primary underline-offset-4 hover:underline"
          href={explorerTx(signature)}
          target="_blank"
          rel="noreferrer"
        >
          View transaction on Solana Explorer
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      )}
      {error && (
        <p className="m-0 text-[13px] text-bad" role="alert">
          {error}
        </p>
      )}
      <CoinGeckoAttribution />
    </Card>
  );
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <div className="grid gap-2">
      <span className="text-[13px] font-medium text-muted-foreground" aria-hidden>
        {label}
      </span>
      <div
        role="radiogroup"
        aria-label={label}
        className="flex h-10 rounded-md border border-border bg-surface-2/50 p-1"
      >
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "flex-1 cursor-pointer rounded-sm text-[13px] font-semibold transition-colors disabled:cursor-default disabled:opacity-50",
              value === o.value
                ? "bg-surface-3 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function QuoteReview({ quote }: { quote: PreparedSell }) {
  const { costs } = quote;
  return (
    <div className="grid gap-4">
      <div className="rounded-lg border border-primary/30 bg-primary/6 p-4">
        <div className="text-[12px] font-semibold tracking-wide text-primary uppercase">
          Confirmed by Jupiter&apos;s live quote
        </div>
        <div className="mt-1 text-[32px] leading-tight font-semibold tracking-tight">
          {formatAmount(quote.receive.amount)} {quote.receive.symbol}
        </div>
        <div className="mt-1 text-[13px] text-muted-foreground">
          ≈ {formatUsd(quote.jupiter.outUsd)} · at least {formatAmount(quote.receive.minAmount)}{" "}
          {quote.receive.symbol} with {quote.receive.slippageBps / 100}% max slippage
        </div>
      </div>

      {quote.warning && (
        <div
          className="flex gap-3 rounded-md border border-warn/30 bg-warn/10 px-4 py-3 text-[13px] text-warn"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{quote.warning}</span>
        </div>
      )}

      <dl className="m-0 grid gap-0 divide-y divide-border rounded-md border border-border text-[13px]">
        <Row label="CoinGecko estimate">
          {formatUsd(quote.coingecko.estimateUsd)}
          {quote.differencePct !== null && (
            <span className="text-faint"> ({formatPct(quote.differencePct)} vs quote)</span>
          )}
        </Row>
        <Row label="Shown value of this amount">{formatUsd(quote.coingecko.shownValueUsd)}</Row>
        <Row label="Price impact (Jupiter)">{formatPct(quote.jupiter.priceImpactPct, 2)}</Row>
        <Row label="Solana network fee">
          {costs.networkFeeSol.toFixed(6)} SOL
          {costs.networkFeeUsd !== null && (
            <span className="text-faint"> ({formatUsd(costs.networkFeeUsd)})</span>
          )}
        </Row>
        {costs.priorityFeeSol > 0 && (
          <Row label="incl. priority fee" faint>
            {costs.priorityFeeSol.toFixed(6)} SOL
          </Row>
        )}
        {costs.accountRentSol > 0 && (
          <Row label={`New ${quote.receive.symbol} account deposit`}>
            {costs.accountRentSol.toFixed(6)} SOL
            <span className="text-faint"> (refundable)</span>
          </Row>
        )}
        <Row label="Swap fees (in quote)">
          {costs.swapFeesUsd === null ? "included in quote" : formatUsd(costs.swapFeesUsd)}
        </Row>
        <Row label="Route">
          {quote.jupiter.route.map((r) => `${r.label} ${r.percent}%`).join(" → ") || "—"}
        </Row>
      </dl>
    </div>
  );
}

function Row({
  label,
  faint = false,
  children,
}: {
  label: string;
  faint?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn("flex items-baseline justify-between gap-4 px-4 py-2.5", faint && "text-faint")}
    >
      <dt className={faint ? "" : "text-muted-foreground"}>{label}</dt>
      <dd className="m-0 text-right font-medium">{children}</dd>
    </div>
  );
}
