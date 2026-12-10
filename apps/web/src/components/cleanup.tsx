"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { api, type CleanupAccount, type CleanupList } from "@/lib/api";
import { batch, isSelected, selectionTotals } from "@/lib/cleanup";
import { formatAmount, formatUsd, shortAddress } from "@/lib/format";
import { explorerAccount, explorerTx, relayAndConfirm, signMany } from "@/lib/sign-and-send";

import { Attribution, Card, ErrorNote, Skeleton } from "./ui";
import { useApi } from "./use-api";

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

  if (state.error && !state.data) return <ErrorNote message={state.error} onRetry={state.reload} />;
  if (!state.data) {
    return (
      <Card>
        <Skeleton lines={5} />
      </Card>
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
  const { signTransaction, signAllTransactions } = useWallet();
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
  const cannotSign = !signTransaction && !signAllTransactions;
  const empty = list.accounts.length === 0;

  return (
    <>
      <Card className="hero">
        <div className="hero-label">Rent locked in token accounts</div>
        <div className="hero-value">{formatSol(list.totalRentLamports / 1e9)}</div>
        <div className="hero-compare">
          <span>
            {list.accounts.length} {list.accounts.length === 1 ? "account" : "accounts"} can be
            closed
          </span>
          {list.solPriceUsd !== null && (
            <span className="pill pill-neutral">
              ≈ {formatUsd((list.totalRentLamports / 1e9) * list.solPriceUsd)}
            </span>
          )}
        </div>
      </Card>

      {empty && (
        <Card>
          <p className="muted">No token accounts to close in this wallet.</p>
        </Card>
      )}

      {GROUPS.map((group) => {
        const rows = list.accounts.filter((a) => a.kind === group.kind);
        if (rows.length === 0) return null;
        const allOn = rows.every((a) => isSelected(a, overrides));
        return (
          <Card key={group.kind} className="list-card">
            <div className="cleanup-head">
              <div>
                <h2>
                  {group.title} <span className="faint">({rows.length})</span>
                </h2>
                <p className="muted small">{group.hint}</p>
              </div>
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => setGroup(group.kind, !allOn)}
              >
                {allOn ? "Clear" : "Select all"}
              </button>
            </div>
            <ul className="cleanup-list">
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
        <Card>
          <h2>Skipped ({list.skipped.length})</h2>
          <p className="muted small">These accounts can&apos;t be closed from here.</p>
          <ul className="cleanup-list">
            {list.skipped.map((s) => (
              <li key={s.address} className="cleanup-skipped">
                <div>
                  <strong>{s.symbol ?? shortAddress(s.mint)}</strong>{" "}
                  <a
                    className="faint small"
                    href={explorerAccount(s.address)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {shortAddress(s.address)}
                  </a>
                </div>
                <div className="muted small">{s.reason}</div>
              </li>
            ))}
          </ul>
          <p className="small">
            <Link className="link" href="/plans">
              Auto mode plans
            </Link>
          </p>
        </Card>
      )}

      {!empty && (
        <Card className="cleanup-action">
          <dl className="kv">
            <div>
              <dt>Selected</dt>
              <dd>
                {totals.count} of {list.accounts.length}
              </dd>
            </div>
            <div>
              <dt>SOL you get back</dt>
              <dd>
                <strong>{formatSol(totals.rentSol)}</strong>
                {totals.rentUsd !== null && (
                  <span className="faint"> ≈ {formatUsd(totals.rentUsd)}</span>
                )}
              </dd>
            </div>
            {totals.lowValueCount > 0 && (
              <div>
                <dt>Low-value tokens burned, if sold now</dt>
                <dd>{formatUsd(totals.giveUpUsd)}</dd>
              </div>
            )}
          </dl>
          <p className="notice small">
            Burned tokens are gone for good. Closing can&apos;t be undone.
          </p>
          {cannotSign && (
            <p className="error small">
              This wallet can&apos;t sign transactions for apps. Connect another wallet to clean up.
            </p>
          )}
          <button
            className="button block"
            disabled={locked || totals.count === 0 || cannotSign}
            onClick={burn}
          >
            {busy ?? `Burn & close ${totals.count} ${totals.count === 1 ? "account" : "accounts"}`}
          </button>
          {!signAllTransactions && signTransaction && (
            <p className="faint small">
              This wallet signs one transaction at a time, so it may ask more than once.
            </p>
          )}
        </Card>
      )}

      {note && <p className="muted small">{note}</p>}
      {progress.length > 0 && (
        <Card>
          <h2>Progress</h2>
          <ul className="cleanup-list">
            {progress.map((p, i) => (
              <li key={i} className="cleanup-progress">
                <div>
                  <div>
                    Transaction {i + 1} · {p.accounts} {p.accounts === 1 ? "account" : "accounts"}
                  </div>
                  <div
                    className={`small ${p.failed ? "error" : p.done ? "tone-good" : "muted"}`}
                    role={p.failed ? "alert" : undefined}
                  >
                    {p.status}
                  </div>
                </div>
                {p.signature && (
                  <a
                    className="link small"
                    href={explorerTx(p.signature)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Solscan
                  </a>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {error && <p className="error small">{error}</p>}
      <Attribution />
    </>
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
    <li>
      <label className="cleanup-row">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={onToggle} />
        <div className="cleanup-main">
          <div className="holding-symbol">{name}</div>
          <div className="holding-amount">
            {a.kind === "empty" ? "Empty" : formatAmount(a.amount)}
          </div>
          <div className="faint small">{a.reason}</div>
        </div>
        <div className="cleanup-values">
          {a.kind !== "empty" && (
            <div>{a.shownValueUsd === null ? "no price" : formatUsd(a.shownValueUsd)}</div>
          )}
          {a.kind === "low_value" && a.ifSoldNowUsd !== null && (
            <div className="faint small">if sold now {formatUsd(a.ifSoldNowUsd)}</div>
          )}
          <div className="tone-good small">+{formatSol(a.rentLamports / 1e9)}</div>
        </div>
      </label>
    </li>
  );
}
