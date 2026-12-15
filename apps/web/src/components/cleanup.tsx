"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { AlertTriangle, ExternalLink, Flame, Wallet } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { api, type CleanupAccount, type CleanupList } from "@/lib/api";
import { batch, isSelected, selectionTotals } from "@/lib/cleanup";
import { formatAmount, formatUsd, shortAddress } from "@/lib/format";
import { explorerAccount, explorerTx, relayAndConfirm, signMany } from "@/lib/sign-and-send";
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { CountUp } from "./count-up";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Skeleton } from "./ui/misc";
import { useApi } from "./use-api";

const H2 = "m-0 text-[15px] font-semibold";

const GROUPS: { kind: CleanupAccount["kind"]; title: string; hint: string }[] = [
  { kind: "empty", title: "Empty accounts", hint: "No tokens inside. Closing returns the rent." },
  {
    kind: "dead",
    title: "Dead tokens",
    hint: "CoinGecko lists no price or no liquidity for these.",
  },
  {
    kind: "low_value",
    title: "Low value",
    hint: "Still worth a little. Burning gives up what selling would return.",
  },
];

interface Progress {
  accounts: number;
  status: string;
  signature: string | null;
  done: boolean;
  failed: boolean;
}

const formatSol = (sol: number) => `${sol.toFixed(sol < 0.001 ? 6 : 4)} SOL`;

export function CleanupView({ address }: { address: string }) {
  const state = useApi(`cleanup:${address}`, () => api.cleanup(address));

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
  if (!state.data) {
    return (
      <div className="grid gap-4" aria-busy aria-label="Loading token accounts">
        <Skeleton className="h-[134px] rounded-lg" />
        <Skeleton className="h-[290px] rounded-lg" />
      </div>
    );
  }
  return <CleanupBody key={address} wallet={address} list={state.data} reload={state.reload} />;
}

function CleanupBody({
  wallet,
  list,
  reload,
}: {
  wallet: string;
  list: CleanupList;
  reload: () => void;
}) {
  const { publicKey, signTransaction, signAllTransactions } = useWallet();
  const { setVisible } = useWalletModal();
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress[]>([]);
  const [note, setNote] = useState<string | null>(null);

  const totals = useMemo(
    () => selectionTotals(list.accounts, overrides, list.solPriceUsd),
    [list, overrides],
  );

  function toggle(account: CleanupAccount) {
    setOverrides((prev) => new Map(prev).set(account.address, !isSelected(account, prev)));
  }

  function setGroup(kind: CleanupAccount["kind"], on: boolean) {
    setOverrides((prev) => {
      const next = new Map(prev);
      for (const a of list.accounts) if (a.kind === kind) next.set(a.address, on);
      return next;
    });
  }

  function update(index: number, patch: Partial<Progress>) {
    setProgress((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  }

  async function burn() {
    const addresses = list.accounts.filter((a) => isSelected(a, overrides)).map((a) => a.address);
    if (addresses.length === 0 || (!signTransaction && !signAllTransactions)) return;
    setError(null);
    setNote(null);
    setProgress([]);
    let landed = 0;
    try {
      setBusy("Preparing transactions…");
      const txs = [];
      for (const group of batch(addresses)) {
        const prepared = await api.prepareCleanup({ wallet, accounts: group });
        txs.push(...prepared.transactions);
      }
      setProgress(
        txs.map((t) => ({
          accounts: t.accounts.length,
          status: "Waiting to be signed",
          signature: null,
          done: false,
          failed: false,
        })),
      );

      setBusy("Waiting for your wallet…");
      const { signed, oneAtATime } = await signMany(
        txs.map((t) => t.transaction),
        signTransaction,
        signAllTransactions,
      );
      if (oneAtATime && txs.length > 1) {
        setNote("This wallet can't sign several at once, so it asked for each one separately.");
      }

      let failures = 0;
      for (const [i, tx] of txs.entries()) {
        setBusy(`Sending ${i + 1} of ${txs.length}…`);
        try {
          const signature = await relayAndConfirm(
            signed[i]!,
            tx.lastValidBlockHeight,
            (status, sig) => update(i, { status, ...(sig ? { signature: sig } : {}) }),
            "cleanup",
          );
          landed++;
          update(i, { status: "Closed", signature, done: true });
        } catch (e) {
          failures++;
          update(i, {
            status: e instanceof Error ? e.message : "Did not go through",
            failed: true,
          });
        }
      }
      if (failures > 0) {
        setError(
          `${failures} of ${txs.length} transactions did not go through. Their accounts are unchanged.`,
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The cleanup did not go through");
    } finally {
      setBusy(null);
      if (landed > 0) {
        setOverrides(new Map());
        reload();
      }
    }
  }

  const locked = busy !== null;
  // Reading needs no wallet; closing needs the wallet that owns these accounts.
  const connected = publicKey?.toBase58() ?? null;
  const isOwner = connected === wallet;
  const cannotSign = isOwner && !signTransaction && !signAllTransactions;
  const empty = list.accounts.length === 0;
  const rentSol = list.totalRentLamports / 1e9;

  return (
    <div className="grid gap-4">
      <Card className="grid gap-2 p-5">
        <div className="text-[13px] font-medium text-muted-foreground">
          Rent locked in token accounts
        </div>
        <CountUp
          value={rentSol}
          format={formatSol}
          className="block text-[44px] leading-none font-semibold tracking-tight"
        />
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <span>
            {list.accounts.length} {list.accounts.length === 1 ? "account" : "accounts"} can be
            closed
          </span>
          {list.solPriceUsd !== null && (
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[12px] font-medium">
              ≈ {formatUsd(rentSol * list.solPriceUsd)}
            </span>
          )}
        </div>
      </Card>

      {empty && (
        <Card className="p-5">
          <p className="m-0 text-[13px] text-muted-foreground">
            No token accounts to close in this wallet.
          </p>
        </Card>
      )}

      {GROUPS.map((group) => {
        const rows = list.accounts.filter((a) => a.kind === group.kind);
        if (rows.length === 0) return null;
        const allOn = rows.every((a) => isSelected(a, overrides));
        const headingId = `cleanup-${group.kind}`;
        return (
          <Card key={group.kind} className="overflow-hidden" aria-labelledby={headingId}>
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
              <div className="grid gap-0.5">
                <h2 id={headingId} className={H2}>
                  {group.title} <span className="font-normal text-faint">({rows.length})</span>
                </h2>
                <p className="m-0 text-[12px] text-muted-foreground">{group.hint}</p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={locked}
                onClick={() => setGroup(group.kind, !allOn)}
              >
                {allOn ? "Clear" : "Select all"}
              </Button>
            </div>
            <ul className="m-0 list-none border-t border-border p-0">
              {rows.map((a) => (
                <CleanupRow
                  key={a.address}
                  account={a}
                  checked={isSelected(a, overrides)}
                  disabled={locked}
                  onToggle={() => toggle(a)}
                />
              ))}
            </ul>
          </Card>
        );
      })}

      {list.skipped.length > 0 && (
        <Card className="grid gap-3 p-5">
          <div className="grid gap-0.5">
            <h2 className={H2}>Skipped ({list.skipped.length})</h2>
            <p className="m-0 text-[12px] text-muted-foreground">
              These accounts can&apos;t be closed from here.
            </p>
          </div>
          <ul className="m-0 grid list-none gap-2 p-0">
            {list.skipped.map((s) => (
              <li key={s.address} className="grid gap-0.5 text-[13px]">
                <div className="flex items-baseline gap-2">
                  <strong>{s.symbol ?? shortAddress(s.mint)}</strong>
                  <a
                    className="text-[12px] text-faint hover:text-muted-foreground"
                    href={explorerAccount(s.address)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {shortAddress(s.address)}
                  </a>
                </div>
                <div className="text-[12px] text-muted-foreground">{s.reason}</div>
              </li>
            ))}
          </ul>
          <Link
            className="w-fit text-[13px] text-primary underline-offset-4 hover:underline"
            href="/plans"
          >
            Auto exit plans
          </Link>
        </Card>
      )}

      {!empty && (
        <Card className="grid gap-3 p-5">
          <dl className="m-0 grid gap-1.5 text-[13px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Selected</dt>
              <dd className="m-0 font-medium">
                {totals.count} of {list.accounts.length}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">SOL you get back</dt>
              <dd className="m-0">
                <strong className="text-good">{formatSol(totals.rentSol)}</strong>
                {totals.rentUsd !== null && (
                  <span className="text-faint"> ≈ {formatUsd(totals.rentUsd)}</span>
                )}
              </dd>
            </div>
            {totals.lowValueCount > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Low-value tokens burned, if sold now</dt>
                <dd className="m-0 font-medium">{formatUsd(totals.giveUpUsd)}</dd>
              </div>
            )}
          </dl>
          <p className="m-0 flex items-center gap-2 text-[12px] text-warn">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            Burned tokens are gone for good. Closing can&apos;t be undone.
          </p>
          {!isOwner ? (
            <>
              {connected !== null && (
                <p className="m-0 text-[13px] text-bad" role="alert">
                  You are connected as {shortAddress(connected)}, but these accounts belong to{" "}
                  {shortAddress(wallet)}. Switch to that wallet to clean up.
                </p>
              )}
              <Button size="lg" onClick={() => setVisible(true)}>
                <Wallet aria-hidden />
                {connected === null ? "Connect wallet to clean up" : "Switch wallet"}
              </Button>
            </>
          ) : (
            <>
              {cannotSign && (
                <p className="m-0 text-[13px] text-bad" role="alert">
                  This wallet can&apos;t sign transactions for apps. Connect another wallet to clean
                  up.
                </p>
              )}
              <Button
                size="lg"
                disabled={locked || totals.count === 0 || cannotSign}
                onClick={burn}
              >
                <Flame aria-hidden />
                {busy ??
                  `Burn & close ${totals.count} ${totals.count === 1 ? "account" : "accounts"}`}
              </Button>
              {!signAllTransactions && signTransaction && (
                <p className="m-0 text-[12px] text-faint">
                  This wallet signs one transaction at a time, so it may ask more than once.
                </p>
              )}
            </>
          )}
        </Card>
      )}

      {note && <p className="m-0 text-[13px] text-muted-foreground">{note}</p>}
      {progress.length > 0 && (
        <Card className="grid gap-3 p-5" aria-live="polite">
          <h2 className={H2}>Progress</h2>
          <ul className="m-0 grid list-none gap-2 p-0">
            {progress.map((p, i) => (
              <li key={i} className="flex items-start justify-between gap-3 text-[13px]">
                <div className="grid gap-0.5">
                  <div>
                    Transaction {i + 1} · {p.accounts} {p.accounts === 1 ? "account" : "accounts"}
                  </div>
                  <div
                    className={cn(
                      "text-[12px]",
                      p.failed ? "text-bad" : p.done ? "text-good" : "text-muted-foreground",
                    )}
                    role={p.failed ? "alert" : undefined}
                  >
                    {p.status}
                  </div>
                </div>
                {p.signature && (
                  <a
                    className="inline-flex shrink-0 items-center gap-1 text-[12px] text-primary underline-offset-4 hover:underline"
                    href={explorerTx(p.signature)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Solana Explorer
                    <ExternalLink className="size-3.5" aria-hidden />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {error && (
        <p className="m-0 text-[13px] text-bad" role="alert">
          {error}
        </p>
      )}
      <CoinGeckoAttribution />
    </div>
  );
}

function CleanupRow({
  account: a,
  checked,
  disabled,
  onToggle,
}: {
  account: CleanupAccount;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const name = a.symbol ?? shortAddress(a.mint);
  return (
    <li className="border-b border-border last:border-0">
      <label
        className={cn(
          "flex min-h-[68px] cursor-pointer items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-2",
          disabled && "cursor-default opacity-60",
        )}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={onToggle}
          className="size-5 shrink-0 cursor-pointer accent-primary"
        />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-[15px] font-semibold">{name}</span>
          <span className="truncate text-[12px] text-muted-foreground">
            {a.kind === "empty" ? "Empty" : formatAmount(a.amount)} · {a.reason}
          </span>
        </span>
        <span className="grid shrink-0 justify-items-end gap-0.5 text-[13px]">
          {a.kind !== "empty" && (
            <span>{a.shownValueUsd === null ? "no price" : formatUsd(a.shownValueUsd)}</span>
          )}
          {a.kind === "low_value" && a.ifSoldNowUsd !== null && (
            <span className="text-[12px] text-faint">if sold now {formatUsd(a.ifSoldNowUsd)}</span>
          )}
          <span className="text-[12px] font-medium text-good">
            +{formatSol(a.rentLamports / 1e9)}
          </span>
        </span>
      </label>
    </li>
  );
}
