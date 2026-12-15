"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, ChevronRight, ClipboardPaste, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { api, type RealValue, type ValuedHolding } from "@/lib/api";
import { formatAmount, formatPct, formatUsd, shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { CountUp } from "./count-up";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Input, Skeleton } from "./ui/misc";
import { useApi } from "./use-api";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isWalletAddress = (s: string) => BASE58.test(s);

/**
 * Wallet home. Any wallet address works, with no connecting: it comes from the URL
 * (?address=, so a view can be shared), else the connected wallet, else the paste box.
 */
export function WalletHome({
  onSelectToken,
  below,
}: {
  onSelectToken?: (holding: ValuedHolding, wallet: string) => void;
  /** More for the wallet being viewed (risk, profit/loss…), under its tokens. */
  below?: (address: string) => ReactNode;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const { publicKey } = useWallet();
  const fromUrl = params.get("address");
  const connected = publicKey?.toBase58() ?? null;
  const address = fromUrl && isWalletAddress(fromUrl) ? fromUrl : connected;

  const show = (a: string | null) => router.replace(a ? `/?address=${a}` : "/", { scroll: false });

  return (
    <div className="grid gap-4" data-slot="wallet-home">
      <AddressBar address={address} connected={connected} onSubmit={show} />
      {address ? (
        <>
          <WalletValue key={address} address={address} onSelectToken={onSelectToken} />
          {below?.(address)}
        </>
      ) : (
        <EmptyState />
      )}
    </div>
  );
}

function AddressBar({
  address,
  connected,
  onSubmit,
}: {
  address: string | null;
  connected: string | null;
  onSubmit: (a: string | null) => void;
}) {
  const [value, setValue] = useState(address ?? "");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setValue(address ?? ""), [address]);

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const a = value.trim();
    if (!isWalletAddress(a)) {
      setError("That isn't a Solana wallet address.");
      return;
    }
    setError(null);
    onSubmit(a);
  }

  async function paste() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      setValue(text);
      if (isWalletAddress(text)) {
        setError(null);
        onSubmit(text);
      }
    } catch {
      // Clipboard permission refused: the user can type or long-press paste instead.
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-2" role="search" aria-label="Look up a wallet">
      <label htmlFor="wallet-address" className="sr-only">
        Solana wallet address
      </label>
      <div className="relative">
        <Input
          id="wallet-address"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="Paste any Solana wallet address"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "wallet-address-error" : undefined}
          className="pr-24 font-mono text-[13px]"
        />
        <div className="absolute inset-y-0 right-1.5 flex items-center gap-1">
          {value ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Clear"
              onClick={() => {
                setValue("");
                setError(null);
                onSubmit(null);
              }}
            >
              <X aria-hidden />
            </Button>
          ) : (
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Paste" onClick={paste}>
              <ClipboardPaste aria-hidden />
            </Button>
          )}
          <Button type="submit" size="icon-sm" aria-label="Show real value">
            <ArrowRight aria-hidden />
          </Button>
        </div>
      </div>
      <div className="flex min-h-5 items-center justify-between gap-2 text-[12px]">
        {error ? (
          <span id="wallet-address-error" role="alert" className="text-bad">
            {error}
          </span>
        ) : (
          <span className="text-faint">No wallet connection needed to look.</span>
        )}
        {connected && address !== connected && (
          <button
            type="button"
            className="cursor-pointer text-primary hover:underline"
            onClick={() => onSubmit(connected)}
          >
            Use my wallet ({shortAddress(connected)})
          </button>
        )}
      </div>
    </form>
  );
}

function EmptyState() {
  return (
    <Card className="p-6">
      <h1 className="m-0 text-[28px] leading-tight font-bold tracking-tight">
        What your wallet shows
        <br />
        <span className="text-muted-foreground">vs what you&apos;d get if you sold.</span>
      </h1>
      <p className="m-0 mt-3 max-w-md text-[14px] text-muted-foreground">
        Paste any Solana wallet above. Each token is valued from its CoinGecko pools: the price your
        own sale would push it to, not the last trade.
      </p>
      <CoinGeckoAttribution className="mt-6 text-left" />
    </Card>
  );
}

function WalletValue({
  address,
  onSelectToken,
}: {
  address: string;
  onSelectToken?: (holding: ValuedHolding, wallet: string) => void;
}) {
  const state = useApi(`real-value:${address}`, () => api.realValue(address), 60_000);
  const data = state.data?.address === address ? state.data : null;

  if (state.error && !data) {
    return (
      <Card className="flex items-center justify-between gap-4 p-5" role="alert">
        <span className="text-[14px] text-bad">{state.error}</span>
        <Button variant="outline" size="sm" onClick={state.reload}>
          Try again
        </Button>
      </Card>
    );
  }
  return (
    <>
      <Hero value={data} address={address} refreshing={state.loading && data !== null} />
      <Holdings value={data} onSelect={(h) => onSelectToken?.(h, address)} />
      <CoinGeckoAttribution />
    </>
  );
}

/** "$4,200 shown, $2,950 if you sold", large, with the difference under it. */
function Hero({
  value,
  address,
  refreshing,
}: {
  value: RealValue | null;
  address: string;
  refreshing: boolean;
}) {
  const t = value?.totals;
  return (
    <Card className="overflow-hidden p-5 sm:p-6" aria-busy={!value}>
      <div className="flex items-center justify-between text-[12px] text-muted-foreground">
        <span className="font-mono">{shortAddress(address)}</span>
        <span aria-live="polite">{refreshing ? "Updating…" : value ? "Live" : "Loading…"}</span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4">
        <div>
          <div className="text-[13px] font-medium text-muted-foreground">Shown</div>
          {t ? (
            <CountUp
              value={t.shownValueUsd}
              format={formatUsd}
              className="block h-10 text-[30px] leading-10 font-semibold tracking-tight sm:h-12 sm:text-[40px] sm:leading-[48px]"
            />
          ) : (
            <Skeleton className="mt-1 h-9 w-32 sm:h-11 sm:w-40" />
          )}
        </div>
        <div>
          <div className="text-[13px] font-medium text-muted-foreground">If you sold</div>
          {t ? (
            <CountUp
              value={t.ifSoldNowUsd}
              format={formatUsd}
              className="block h-10 text-[30px] leading-10 font-semibold tracking-tight text-primary sm:h-12 sm:text-[40px] sm:leading-[48px]"
            />
          ) : (
            <Skeleton className="mt-1 h-9 w-32 sm:h-11 sm:w-40" />
          )}
        </div>
      </div>
      <div className="mt-4 flex h-8 items-center gap-2 border-t border-border pt-3 text-[14px]">
        {t ? (
          t.gapUsd >= 0.01 ? (
            <>
              <span className="font-semibold text-bad">
                <CountUp value={t.gapUsd} format={(n) => `−${formatUsd(n)}`} />
              </span>
              <span className="text-muted-foreground">
                difference ({formatPct(t.gapPct)}), from the price drop your own sale would cause
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">
              No real difference: these pools are deep enough for this wallet.
            </span>
          )
        ) : (
          <Skeleton className="h-4 w-64" />
        )}
      </div>
    </Card>
  );
}

const ROW = "flex h-[68px] items-center gap-3 px-4";

function Holdings({
  value,
  onSelect,
}: {
  value: RealValue | null;
  onSelect: (h: ValuedHolding) => void;
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex h-10 items-center justify-between border-b border-border px-4 text-[12px] font-medium text-muted-foreground">
        <span>Token</span>
        <span>Shown → if you sold</span>
      </div>
      {!value ? (
        <ul className="m-0 list-none p-0" aria-label="Loading tokens">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} className={cn(ROW, "border-b border-border last:border-0")}>
              <Skeleton className="size-9 rounded-full" />
              <div className="flex-1">
                <Skeleton className="h-4 w-16" />
                <Skeleton className="mt-1.5 h-3 w-24" />
              </div>
              <div className="flex flex-col items-end">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="mt-1.5 h-3 w-14" />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <>
          {value.holdings.length === 0 && (
            <p className="m-0 px-4 py-5 text-[14px] text-muted-foreground">
              No tokens CoinGecko tracks in this wallet.
            </p>
          )}
          <motion.ul
            className="m-0 list-none p-0"
            initial="hidden"
            animate="shown"
            variants={{ shown: { transition: { staggerChildren: 0.03 } } }}
          >
            <AnimatePresence initial={false}>
              {value.holdings.map((h) => (
                <motion.li
                  key={h.mint}
                  className="border-b border-border last:border-0"
                  variants={{ hidden: { opacity: 0, y: 4 }, shown: { opacity: 1, y: 0 } }}
                >
                  <HoldingRow holding={h} onSelect={() => onSelect(h)} />
                </motion.li>
              ))}
            </AnimatePresence>
          </motion.ul>
          {(value.untrackedCount > 0 || value.notCheckedCount > 0) && (
            <div className="grid gap-1 border-t border-border px-4 py-3 text-[13px] text-muted-foreground">
              {value.untrackedCount > 0 && (
                <span>
                  {value.untrackedCount} {value.untrackedCount === 1 ? "token" : "tokens"} not
                  tracked by CoinGecko
                </span>
              )}
              {value.notCheckedCount > 0 && (
                <span>
                  {value.notCheckedCount} more {value.notCheckedCount === 1 ? "token" : "tokens"}{" "}
                  not checked (wallet has over 300)
                </span>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function HoldingRow({ holding: h, onSelect }: { holding: ValuedHolding; onSelect: () => void }) {
  const tone =
    h.noLiquidity || h.gapPct >= 0.2
      ? "text-bad"
      : h.gapPct >= 0.05
        ? "text-warn"
        : "text-muted-foreground";
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`${h.symbol}: ${formatUsd(h.shownValueUsd)} shown, ${formatUsd(h.ifSoldNowUsd)} if you sold. See exit options`}
      className={cn(ROW, "w-full cursor-pointer text-left transition-colors hover:bg-surface-2")}
    >
      {h.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={h.imageUrl}
          alt=""
          width={36}
          height={36}
          loading="lazy"
          className="size-9 shrink-0 rounded-full bg-surface-2"
        />
      ) : (
        <span
          className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] font-bold text-muted-foreground"
          aria-hidden
        >
          {h.symbol.slice(0, 2).toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{h.symbol}</span>
        <span className="block truncate text-[12px] text-muted-foreground">
          {formatAmount(h.amount)}
        </span>
      </span>
      <span className="flex flex-col items-end">
        <span className="text-[15px] font-semibold">
          <span className="font-medium text-muted-foreground">{formatUsd(h.shownValueUsd)}</span>
          <span className="px-1 text-faint" aria-hidden>
            →
          </span>
          {formatUsd(h.ifSoldNowUsd)}
        </span>
        <span className={cn("text-[12px] font-medium", tone)}>
          {h.noLiquidity
            ? "no pool liquidity"
            : h.gapUsd >= 0.01
              ? `−${formatUsd(h.gapUsd)} (${formatPct(h.gapPct)})`
              : "no real difference"}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-faint" aria-hidden />
    </button>
  );
}
