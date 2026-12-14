"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { fromRawAmount, toRawAmount } from "@/lib/amount";
import {
  api,
  ApiError,
  type AutoMode,
  type AutoPartStatus,
  type AutoPlanStatus,
  type AutoPlanView,
  type CreatedPlan,
  type ExitOptionsResponse,
} from "@/lib/api";
import {
  dueTimes,
  lamportsToSol,
  MAX_PARTS,
  minOutRaw,
  parseHours,
  parsePrice,
  splitRaw,
  toLocalInput,
} from "@/lib/auto-plan";
import { formatAmount, formatPrice, formatUsdCompact, shortAddress } from "@/lib/format";
import { EXIT_GUARD_PROGRAM_ID } from "@/lib/config";
import { explorerAccount, explorerTx, SaleExpiredError, signAndSend } from "@/lib/sign-and-send";

import { Card, ErrorNote, Skeleton } from "./ui";
import { useApi } from "./use-api";
import { useWalletSession } from "./use-wallet-session";

const POLL_MS = 20_000;
/** Plans that can still sell, or are waiting for the user's signature. */
/** Same limit as the API. */
const MAX_PLAN_DAYS = 90;
const LIVE: AutoPlanStatus[] = ["awaiting_signature", "active", "paused"];

const PLAN_STATUS: Record<AutoPlanStatus, { label: string; tone: string }> = {
  awaiting_signature: { label: "Waiting for your signature", tone: "pill-warn" },
  active: { label: "Active", tone: "pill-ok" },
  paused: { label: "Paused", tone: "pill-warn" },
  completed: { label: "Completed", tone: "pill-neutral" },
  cancelled: { label: "Cancelled", tone: "pill-neutral" },
  expired: { label: "Ended", tone: "pill-neutral" },
  permission_removed: { label: "Permission removed", tone: "pill-neutral" },
};

const PART_STATUS: Record<AutoPartStatus, { label: string; tone: string }> = {
  scheduled: { label: "Scheduled", tone: "pill-neutral" },
  executing: { label: "Selling…", tone: "pill-warn" },
  done: { label: "Sold", tone: "pill-ok" },
  waiting_price: { label: "Waiting for price", tone: "pill-warn" },
  failed: { label: "Failed", tone: "pill-bad" },
  cancelled: { label: "Cancelled", tone: "pill-neutral" },
};

type Session = ReturnType<typeof useWalletSession>;

/**
 * The signed-in user's auto-mode state. A 401 from the API (expired session) is
 * reported as "signed-out" so the screen can show the sign-in step again.
 * Reloads every 20 s while a plan is live.
 */
export function useAutoMode(address: string) {
  const session = useWalletSession();
  const signedIn = session.state.status === "signed-in";
  const auto = useApi<AutoMode | "signed-out">(signedIn ? `auto:${address}` : null, () =>
    api.auto().catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 401) return "signed-out" as const;
      throw e;
    }),
  );
  const data = auto.data;
  const live =
    data !== null && data !== "signed-out" && data.plans.some((p) => LIVE.includes(p.status));
  const { reload } = auto;

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => document.visibilityState === "visible" && reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [live, reload]);

  return { session, auto };
}

/** Shown when /me routes need a session: same wallet-message sign-in as the account page. */
export function AutoSignIn({ session }: { session: Session }) {
  const { state, address, signIn, error } = session;
  if (state.status === "checking") return <Skeleton lines={2} />;
  return (
    <div className="stack">
      <p className="muted small">
        Auto mode is tied to your account. Sign a message to prove you own{" "}
        {address ? <code>{shortAddress(address)}</code> : "this wallet"}. It is free and sends no
        transaction.
      </p>
      <button
        className="button secondary block"
        onClick={signIn}
        disabled={state.status === "signing-in" || !address}
      >
        {state.status === "signing-in" ? "Waiting for wallet…" : "Sign in with wallet"}
      </button>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

/** "Auto mode" on the token exit page: notice, plan form, and this token's plans. */
export function AutoModeSection({
  wallet,
  token,
  balance,
}: {
  wallet: string;
  token: ExitOptionsResponse["token"];
  balance: ExitOptionsResponse["balance"];
}) {
  const { session, auto } = useAutoMode(wallet);
  const signedOut = session.state.status !== "signed-in" || auto.data === "signed-out";

  return (
    <Card className="auto">
      <div className="row">
        <h2>Auto mode</h2>
        <Link href="/plans" className="link small">
          All plans ›
        </Link>
      </div>
      <p className="muted small">
        Sell {token.symbol} in parts while you are away. Each part sells only at or above the lowest
        price you set.
      </p>
      {signedOut ? (
        <AutoSignIn session={session} />
      ) : auto.error && !auto.data ? (
        <ErrorNote message={auto.error} onRetry={auto.reload} />
      ) : !auto.data || auto.data === "signed-out" ? (
        <Skeleton lines={3} />
      ) : (
        <AutoModeBody data={auto.data} token={token} balance={balance} reload={auto.reload} />
      )}
    </Card>
  );
}

function AutoModeBody({
  data,
  token,
  balance,
  reload,
}: {
  data: AutoMode;
  token: ExitOptionsResponse["token"];
  balance: ExitOptionsResponse["balance"];
  reload: () => void;
}) {
  const plans = data.plans.filter((p) => p.mint === token.address);
  const livePlan = plans.find((p) => LIVE.includes(p.status));

  return (
    <div className="stack">
      {plans.map((plan) => (
        <PlanCard
          key={plan.id}
          plan={plan}
          outputDecimals={data.outputDecimals}
          outputSymbol={data.outputSymbol}
          onChanged={reload}
        />
      ))}

      {!data.enabled ? (
        <div className="notice">
          Auto mode is off right now.{data.disabledReason ? ` ${data.disabledReason}` : ""}
        </div>
      ) : livePlan ? (
        <p className="muted small">
          {token.symbol} already has a plan. Cancel it to set up a different one.
        </p>
      ) : !data.noticeAcceptedAt ? (
        <AutoNotice data={data} symbol={token.symbol} onAccepted={reload} />
      ) : balance.sellableAmount <= 0 ? (
        <p className="muted small">There is no {token.symbol} you can sell right now.</p>
      ) : (
        <PlanForm data={data} token={token} balance={balance} onStarted={reload} />
      )}
    </div>
  );
}

function AutoNotice({
  data,
  symbol,
  onAccepted,
}: {
  data: AutoMode;
  symbol: string;
  onAccepted: () => void;
}) {
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await api.acceptAutoNotice();
      onAccepted();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
      setBusy(false);
    }
  }

  return (
    <div className="auto-notice">
      <h3>This program has not been audited</h3>
      <p className="small">
        Auto mode uses an on-chain program (
        <a
          className="link"
          href={explorerAccount(data.programId ?? EXIT_GUARD_PROGRAM_ID, "guard")}
          target="_blank"
          rel="noreferrer"
        >
          {shortAddress(data.programId ?? EXIT_GUARD_PROGRAM_ID)}
        </a>
        ) that no outside firm has reviewed. Bugs in it could cost you tokens.
      </p>
      <p className="small">When you start a plan, you give it permission to:</p>
      <ul className="small">
        <li>sell up to your plan size of this one token ({symbol}), and nothing else;</li>
        <li>sell each part only at or above the lowest price per part you set;</li>
        <li>sell only until the end date you set.</li>
      </ul>
      <p className="small">
        The program enforces the lowest prices, the plan size and the end date. When each part sells
        is decided by our server. If its key were ever misused, unsold parts could be sold before
        their time, but still never below their lowest price. Cancelling in the app stops our server
        at once; approving the closing transaction also removes the permission on Solana.
      </p>
      <ul className="small">
        <li>You can cancel a plan or remove the permission at any time.</li>
        <li>
          Our server&apos;s key
          {data.executor ? (
            <>
              {" "}
              (<code>{shortAddress(data.executor)}</code>)
            </>
          ) : null}{" "}
          pays the network fees and sends each sale.
        </li>
        <li>Proceeds go to your own {data.outputSymbol} account.</li>
      </ul>
      <label className="check">
        <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
        <span>I understand the program is not audited and what it can do.</span>
      </label>
      <button className="button block" disabled={!ticked || busy} onClick={accept}>
        {busy ? "Saving…" : "Continue"}
      </button>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

const formatRaw = (raw: string, decimals: number) =>
  formatAmount(Number(fromRawAmount(raw, decimals)));

const formatTime = (ms: number | string) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function txError(e: unknown): string {
  if (e instanceof SaleExpiredError) {
    return "The transaction expired before it landed on Solana. Nothing changed on-chain.";
  }
  const message = e instanceof Error ? e.message : "The transaction did not go through";
  return message.replace(/^The sale failed on-chain/, "The transaction failed on-chain");
}

interface DraftPart {
  amountRaw: string;
  priceInput: string;
  lowestPrice: string | null;
  minOutRaw: string | null;
  dueMs: number | null;
}

function PlanForm({
  data,
  token,
  balance,
  onStarted,
}: {
  data: AutoMode;
  token: ExitOptionsResponse["token"];
  balance: ExitOptionsResponse["balance"];
  onStarted: () => void;
}) {
  const { signTransaction } = useWallet();
  const decimals = balance.decimals;
  const [size, setSize] = useState("");
  const [count, setCount] = useState(1);
  const [first, setFirst] = useState("");
  const [spacing, setSpacing] = useState("");
  const [expires, setExpires] = useState("");
  const [priceAll, setPriceAll] = useState("");
  const [editEach, setEditEach] = useState(false);
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [created, setCreated] = useState<CreatedPlan | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  // Set once the permission transaction confirmed; a retry then only re-activates.
  const [landed, setLanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // ---- Draft and validation ----
  const sizeRaw = toRawAmount(size, decimals);
  const tooMuch = sizeRaw !== null && BigInt(sizeRaw) > BigInt(balance.sellableRawAmount);
  const tooSmall = sizeRaw !== null && BigInt(sizeRaw) < BigInt(count);
  const amounts = sizeRaw && !tooMuch && !tooSmall ? splitRaw(sizeRaw, count) : null;
  const firstMs = first ? new Date(first).getTime() : NaN;
  const firstOk = Number.isFinite(firstMs);
  const firstPast = firstOk && firstMs < now - 60_000;
  const spacingHours = count > 1 ? parseHours(spacing) : 0;
  const dues = firstOk && spacingHours !== null ? dueTimes(firstMs, spacingHours, count) : null;
  const lastDue = dues?.[dues.length - 1] ?? null;
  const expiresMs = expires ? new Date(expires).getTime() : NaN;
  const expiresTooLate =
    Number.isFinite(expiresMs) && expiresMs > Date.now() + MAX_PLAN_DAYS * 86_400_000;
  const expiresOk =
    Number.isFinite(expiresMs) && lastDue !== null && expiresMs > lastDue && !expiresTooLate;

  const parts: DraftPart[] = Array.from({ length: count }, (_, i) => {
    const priceInput = editEach ? (overrides[i] ?? priceAll) : priceAll;
    const lowestPrice = parsePrice(priceInput);
    const amountRaw = amounts?.[i] ?? "0";
    return {
      amountRaw,
      priceInput,
      lowestPrice,
      minOutRaw:
        amounts && lowestPrice
          ? minOutRaw(amountRaw, decimals, lowestPrice, data.outputDecimals)
          : null,
      dueMs: dues?.[i] ?? null,
    };
  });
  const pricesOk = parts.every((p) => p.lowestPrice !== null);
  const ready = amounts !== null && dues !== null && !firstPast && expiresOk && pricesOk;
  const totalMinOut =
    ready && parts.every((p) => p.minOutRaw)
      ? parts.reduce((sum, p) => sum + BigInt(p.minOutRaw ?? "0"), 0n).toString()
      : null;
  const locked = busy !== null || created !== null;

  async function create() {
    if (!ready || !sizeRaw || !dues) return;
    setError(null);
    setBusy("Preparing the permission transaction…");
    try {
      const result = await api.createPlan({
        mint: token.address,
        sizeLimitRaw: sizeRaw,
        expiresAt: new Date(expiresMs).toISOString(),
        parts: parts.map((p, i) => ({
          amountRaw: p.amountRaw,
          lowestPrice: p.lowestPrice ?? "",
          dueAt: new Date(dues[i] ?? firstMs).toISOString(),
        })),
      });
      setCreated(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not prepare the plan");
    } finally {
      setBusy(null);
    }
  }

  async function approve() {
    if (!created || !signTransaction) return;
    setError(null);
    try {
      let sig = landed;
      if (!sig) {
        sig = await signAndSend(
          created.transaction,
          created.lastValidBlockHeight,
          signTransaction,
          (status, s) => {
            setBusy(status);
            if (s) setSignature(s);
          },
          "guard",
        );
        setLanded(sig);
      }
      setBusy("Starting the plan…");
      await api.activatePlan(created.plan.id, sig);
      setCreated(null);
      setSignature(null);
      setLanded(null);
      onStarted();
    } catch (e) {
      setError(txError(e));
    } finally {
      setBusy(null);
    }
  }

  async function discard() {
    if (!created) return;
    setError(null);
    setBusy("Discarding…");
    try {
      await api.cancelPlan(created.plan.id);
      setCreated(null);
      setSignature(null);
      onStarted();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not discard the unsigned plan");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack auto-form">
      <h3>New plan</h3>

      <label className="field">
        <span className="label">Plan size (most {token.symbol} it may sell)</span>
        <div className="row">
          <input
            className="input"
            inputMode="decimal"
            value={size}
            disabled={locked}
            onChange={(e) => setSize(e.target.value)}
          />
          <button
            type="button"
            className="button secondary"
            disabled={locked}
            onClick={() => setSize(fromRawAmount(balance.sellableRawAmount, decimals))}
          >
            Max
          </button>
        </div>
        <span className="faint small">
          Available: {formatAmount(balance.sellableAmount)} {token.symbol}
        </span>
        {sizeRaw === null && size.trim() !== "" && (
          <span className="error small">Enter an amount like 12.5</span>
        )}
        {tooMuch && <span className="error small">That is more than you can sell.</span>}
        {tooSmall && <span className="error small">Too small to split into {count} parts.</span>}
      </label>

      <div className="auto-grid">
        <label className="field">
          <span className="label">Number of parts</span>
          <select
            className="input"
            value={count}
            disabled={locked}
            onChange={(e) => setCount(Number(e.target.value))}
          >
            {Array.from({ length: MAX_PARTS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {count > 1 && (
          <label className="field">
            <span className="label">Every (hours)</span>
            <input
              className="input"
              inputMode="decimal"
              value={spacing}
              disabled={locked}
              onChange={(e) => setSpacing(e.target.value)}
            />
            {spacing.trim() !== "" && spacingHours === null && (
              <span className="error small">Enter hours like 4 or 1.5</span>
            )}
          </label>
        )}
      </div>

      <div className="auto-grid">
        <label className="field">
          <span className="label">First part at</span>
          <div className="row">
            <input
              className="input"
              type="datetime-local"
              value={first}
              disabled={locked}
              onChange={(e) => setFirst(e.target.value)}
            />
            <button
              type="button"
              className="button secondary"
              disabled={locked}
              onClick={() => setFirst(toLocalInput(Date.now()))}
            >
              Now
            </button>
          </div>
          {firstPast && <span className="error small">This time has passed.</span>}
        </label>
        <label className="field">
          <span className="label">End date (plan stops selling after this)</span>
          <input
            className="input"
            type="datetime-local"
            value={expires}
            disabled={locked}
            onChange={(e) => setExpires(e.target.value)}
          />
          {expiresTooLate && (
            <span className="error small">Plans can run for at most {MAX_PLAN_DAYS} days.</span>
          )}
          {expires && lastDue !== null && !expiresTooLate && !expiresOk && (
            <span className="error small">
              Must be after the last part ({formatTime(lastDue)}).
            </span>
          )}
        </label>
      </div>

      <label className="field">
        <span className="label">Lowest price per part (USDC per {token.symbol})</span>
        <input
          className="input"
          inputMode="decimal"
          value={priceAll}
          disabled={locked}
          onChange={(e) => setPriceAll(e.target.value)}
        />
        <span className="faint small">
          Current CoinGecko price, for reference only: {formatPrice(token.priceUsd)}
        </span>
        {priceAll.trim() !== "" && parsePrice(priceAll) === null && (
          <span className="error small">Enter a price above 0, like 0.0012</span>
        )}
      </label>
      {count > 1 && (
        <label className="check">
          <input
            type="checkbox"
            checked={editEach}
            disabled={locked}
            onChange={(e) => setEditEach(e.target.checked)}
          />
          <span>Set a different lowest price for each part</span>
        </label>
      )}

      <ol className="auto-parts">
        {parts.map((p, i) => (
          <li key={i}>
            <div className="row">
              <strong>Part {i + 1}</strong>
              <span className="muted small">{p.dueMs !== null ? formatTime(p.dueMs) : "—"}</span>
            </div>
            <dl className="kv">
              <div>
                <dt>Sells</dt>
                <dd>{amounts ? `${formatRaw(p.amountRaw, decimals)} ${token.symbol}` : "—"}</dd>
              </div>
              <div>
                <dt>Lowest price</dt>
                <dd>{p.lowestPrice ? `${p.lowestPrice} USDC` : "—"}</dd>
              </div>
              <div>
                <dt>Returns at least</dt>
                <dd>
                  {p.minOutRaw
                    ? `${formatRaw(p.minOutRaw, data.outputDecimals)} ${data.outputSymbol}`
                    : "—"}
                </dd>
              </div>
            </dl>
            {editEach && (
              <input
                className="input"
                inputMode="decimal"
                aria-label={`Lowest price for part ${i + 1}`}
                value={p.priceInput}
                disabled={locked}
                onChange={(e) => setOverrides((o) => ({ ...o, [i]: e.target.value }))}
              />
            )}
          </li>
        ))}
      </ol>
      {totalMinOut && (
        <p className="small">
          If every part sells, you receive at least{" "}
          <strong>
            {formatRaw(totalMinOut, data.outputDecimals)} {data.outputSymbol}
          </strong>
          . A part whose price is below its lowest price waits instead of selling.
        </p>
      )}

      {!created && (
        <button className="button block" disabled={!ready || locked} onClick={create}>
          {busy ?? "Grant permission & start plan"}
        </button>
      )}

      {created && (
        <div className="quote">
          <div className="label">Approve in your wallet</div>
          <p className="small">
            This lets the program sell up to{" "}
            <strong>
              {formatRaw(created.plan.sizeLimitRaw, created.plan.decimals)} {created.plan.symbol}
            </strong>{" "}
            from your wallet, part by part, never below each part&apos;s lowest price, until{" "}
            {formatTime(created.plan.expiresAt)}.
          </p>
          <dl className="kv">
            <div>
              <dt>Solana network fee</dt>
              <dd>{lamportsToSol(created.costs.networkFeeLamports)} SOL</dd>
            </div>
            <div>
              <dt>Plan account deposit</dt>
              <dd>
                {lamportsToSol(created.costs.planRentLamports)} SOL
                <span className="faint"> (refunded when cancelled)</span>
              </dd>
            </div>
            {created.costs.accountRentLamports > 0 && (
              <div>
                <dt>New {data.outputSymbol} account deposit</dt>
                <dd>{lamportsToSol(created.costs.accountRentLamports)} SOL</dd>
              </div>
            )}
          </dl>
          {!signTransaction && (
            <p className="error small">
              This wallet can&apos;t sign transactions for apps. Connect another wallet.
            </p>
          )}
          <button
            className="button block"
            disabled={busy !== null || !signTransaction}
            onClick={approve}
          >
            {busy ?? (landed ? "Try starting the plan again" : "Approve in wallet")}
          </button>
          {!landed && (
            <button className="button secondary block" disabled={busy !== null} onClick={discard}>
              Don&apos;t start this plan
            </button>
          )}
        </div>
      )}

      {signature && (
        <p className="small">
          <a
            className="link"
            href={explorerTx(signature, "guard")}
            target="_blank"
            rel="noreferrer"
          >
            View transaction on Solscan
          </a>
        </p>
      )}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

/** One plan with its parts and the cancel / remove-permission actions. */
export function PlanCard({
  plan,
  outputDecimals,
  outputSymbol,
  onChanged,
  showToken = false,
}: {
  plan: AutoPlanView;
  outputDecimals: number;
  outputSymbol: string;
  onChanged: () => void;
  showToken?: boolean;
}) {
  const { signTransaction } = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const status = PLAN_STATUS[plan.status];
  const canCancel = LIVE.includes(plan.status);
  const canClose = !canCancel;
  const canResume = plan.status === "paused";
  const canRevoke = plan.status !== "awaiting_signature" && plan.status !== "permission_removed";

  async function send(transaction: string, lastValidBlockHeight: number) {
    if (!signTransaction) throw new Error("This wallet can't sign transactions for apps.");
    await signAndSend(
      transaction,
      lastValidBlockHeight,
      signTransaction,
      (s, sig) => {
        setBusy(s);
        if (sig) setSignature(sig);
      },
      "guard",
    );
  }

  async function cancel() {
    setError(null);
    setNote(null);
    setSignature(null);
    setBusy("Cancelling…");
    try {
      const result = await api.cancelPlan(plan.id);
      onChanged();
      if (result.transaction && result.lastValidBlockHeight !== null) {
        setNote(
          "The plan is stopped: no more parts will sell. Approve in your wallet to close the plan on-chain.",
        );
        await send(result.transaction, result.lastValidBlockHeight);
        setNote("Plan cancelled and closed on-chain.");
      } else {
        setNote(canClose ? "Nothing is left to close on Solana." : "Plan cancelled.");
      }
    } catch (e) {
      setError(txError(e));
    } finally {
      setBusy(null);
      onChanged();
    }
  }

  async function resume() {
    setError(null);
    setNote(null);
    setBusy("Resuming…");
    try {
      await api.resumePlan(plan.id);
      setNote("Plan resumed. Pool liquidity is now measured from today.");
    } catch (e) {
      setError(txError(e));
    } finally {
      setBusy(null);
      onChanged();
    }
  }

  async function revoke() {
    setError(null);
    setNote(null);
    setSignature(null);
    setBusy("Preparing…");
    try {
      const result = await api.revokePermission(plan.mint);
      onChanged();
      if (result.cancelledPlanIds.length > 0) {
        setNote(`Stopped ${result.cancelledPlanIds.length} plan(s). Approve in your wallet.`);
      }
      await send(result.transaction, result.lastValidBlockHeight);
      setNote(`Permission to move your ${plan.symbol} removed.`);
    } catch (e) {
      setError(txError(e));
    } finally {
      setBusy(null);
      onChanged();
    }
  }

  return (
    <div className="auto-plan">
      <div className="row">
        <div>
          {showToken ? (
            <Link href={`/exit/${encodeURIComponent(plan.mint)}`} className="auto-plan-title">
              {plan.symbol} ›
            </Link>
          ) : (
            <span className="auto-plan-title">Plan for {plan.symbol}</span>
          )}
          <div className="faint small">Started {formatTime(plan.createdAt)}</div>
        </div>
        <span className={`pill ${status.tone}`}>{status.label}</span>
      </div>
      {plan.statusReason && <div className="notice small">{plan.statusReason}</div>}

      <dl className="kv">
        <div>
          <dt>Sold</dt>
          <dd>
            {formatRaw(plan.soldRaw, plan.decimals)} of{" "}
            {formatRaw(plan.sizeLimitRaw, plan.decimals)} {plan.symbol}
          </dd>
        </div>
        <div>
          <dt>Received</dt>
          <dd>
            {formatRaw(plan.receivedRaw, outputDecimals)} {outputSymbol}
          </dd>
        </div>
        <div>
          <dt>Ends</dt>
          <dd>{formatTime(plan.expiresAt)}</dd>
        </div>
        <div>
          <dt>Pool liquidity at start</dt>
          <dd>{formatUsdCompact(plan.liquidityBaselineUsd)}</dd>
        </div>
        <div>
          <dt>Plan account</dt>
          <dd>
            <a
              className="link"
              href={explorerAccount(plan.planAddress, "guard")}
              target="_blank"
              rel="noreferrer"
            >
              {shortAddress(plan.planAddress)}
            </a>
          </dd>
        </div>
      </dl>

      <ol className="auto-parts">
        {plan.parts.map((part) => {
          const ps = PART_STATUS[part.status];
          return (
            <li key={part.index}>
              <div className="row">
                <strong>Part {part.index + 1}</strong>
                <span className={`pill ${ps.tone}`}>{ps.label}</span>
              </div>
              <dl className="kv">
                <div>
                  <dt>{part.executedAt ? "Sold at" : "Due"}</dt>
                  <dd>{formatTime(part.executedAt ?? part.dueAt)}</dd>
                </div>
                <div>
                  <dt>Amount</dt>
                  <dd>
                    {formatRaw(part.amountRaw, plan.decimals)} {plan.symbol}
                  </dd>
                </div>
                <div>
                  <dt>Lowest price</dt>
                  <dd>{part.lowestPrice} USDC</dd>
                </div>
                <div>
                  <dt>{part.outRaw ? "Received" : "Returns at least"}</dt>
                  <dd>
                    {formatRaw(part.outRaw ?? part.minOutRaw, outputDecimals)} {outputSymbol}
                  </dd>
                </div>
                {part.signature && (
                  <div>
                    <dt>Transaction</dt>
                    <dd>
                      <a
                        className="link"
                        href={explorerTx(part.signature, "guard")}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View on Solscan
                      </a>
                    </dd>
                  </div>
                )}
              </dl>
              {part.lastError && part.status !== "done" && (
                <p className="faint small">
                  {part.lastError}
                  {part.attempts > 1 ? ` (${part.attempts} attempts)` : ""}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      {(canCancel || canClose || canRevoke) && (
        <div className="stack">
          {canCancel && (
            <p className="faint small">
              Cancel plan stops our server from selling right away. The plan and its permission stay
              on Solana until you approve closing them in your wallet, which also returns the
              deposit.
            </p>
          )}
          {canResume && (
            <p className="faint small">
              Resume sells the remaining parts again, with pool liquidity measured from now.
            </p>
          )}
          {canClose && (
            <p className="faint small">
              Close plan removes the plan account from Solana and returns its deposit. You need this
              before starting a new plan for {plan.symbol}.
            </p>
          )}
          {canRevoke && (
            <p className="faint small">
              Remove permission takes back the program&apos;s permission to move your {plan.symbol}{" "}
              and stops every plan for it.
            </p>
          )}
          <div className="auto-actions">
            {canResume && (
              <button className="button" disabled={busy !== null} onClick={resume}>
                Resume plan
              </button>
            )}
            {canCancel && (
              <button className="button secondary" disabled={busy !== null} onClick={cancel}>
                Cancel plan
              </button>
            )}
            {canClose && (
              <button className="button secondary" disabled={busy !== null} onClick={cancel}>
                Close plan
              </button>
            )}
            {canRevoke && (
              <button className="button danger" disabled={busy !== null} onClick={revoke}>
                Remove permission
              </button>
            )}
          </div>
        </div>
      )}

      {busy && <p className="muted small">{busy}</p>}
      {note && <p className="small">{note}</p>}
      {signature && (
        <p className="small">
          <a
            className="link"
            href={explorerTx(signature, "guard")}
            target="_blank"
            rel="noreferrer"
          >
            View transaction on Solscan
          </a>
        </p>
      )}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

/** All of the user's plans, for /plans. */
export function PlansScreen({ wallet }: { wallet: string }) {
  const { session, auto } = useAutoMode(wallet);
  const signedOut = session.state.status !== "signed-in" || auto.data === "signed-out";

  if (signedOut) {
    return (
      <Card>
        <h2>Sign in</h2>
        <AutoSignIn session={session} />
      </Card>
    );
  }
  if (auto.error && !auto.data) return <ErrorNote message={auto.error} onRetry={auto.reload} />;
  if (!auto.data || auto.data === "signed-out") {
    return (
      <Card>
        <Skeleton lines={4} />
      </Card>
    );
  }

  const data = auto.data;
  const plans = [...data.plans].sort((a, b) => {
    const live = Number(LIVE.includes(b.status)) - Number(LIVE.includes(a.status));
    return live || b.createdAt.localeCompare(a.createdAt);
  });

  return (
    <>
      {!data.enabled && (
        <div className="notice">
          Auto mode is off right now.{data.disabledReason ? ` ${data.disabledReason}` : ""}
        </div>
      )}
      <p className="faint small">
        Program{" "}
        <a
          className="link"
          href={explorerAccount(data.programId ?? EXIT_GUARD_PROGRAM_ID, "guard")}
          target="_blank"
          rel="noreferrer"
        >
          {shortAddress(data.programId ?? EXIT_GUARD_PROGRAM_ID)}
        </a>{" "}
        · not audited
      </p>
      {plans.length === 0 ? (
        <Card>
          <h2>No plans yet</h2>
          <p className="muted">
            Open a token from{" "}
            <Link href="/exit" className="link">
              Exit
            </Link>{" "}
            to set up a plan.
          </p>
        </Card>
      ) : (
        plans.map((plan) => (
          <Card key={plan.id}>
            <PlanCard
              plan={plan}
              outputDecimals={data.outputDecimals}
              outputSymbol={data.outputSymbol}
              onChanged={auto.reload}
              showToken
            />
          </Card>
        ))
      )}
    </>
  );
}
