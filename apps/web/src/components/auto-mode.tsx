"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ChevronRight,
  ExternalLink,
  Info,
  Loader2,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";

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
import { EXIT_GUARD_NETWORK, EXIT_GUARD_PROGRAM_ID } from "@/lib/config";
import { formatAmount, formatPrice, formatUsdCompact, shortAddress } from "@/lib/format";
import { networkLabel } from "@/lib/network";
import { explorerAccount, explorerTx, SaleExpiredError, signAndSend } from "@/lib/sign-and-send";
import { cn } from "@/lib/utils";

import { useApi } from "./use-api";
import { useWalletSession } from "./use-wallet-session";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Badge, Input, Skeleton } from "./ui/misc";

const POLL_MS = 20_000;
/** Same limit as the API. */
const MAX_PLAN_DAYS = 90;
/** Plans that can still sell, or are waiting for the user's signature. */
const LIVE: AutoPlanStatus[] = ["awaiting_signature", "active", "paused"];
const GUARD_CLUSTER = networkLabel(EXIT_GUARD_NETWORK);
const EXPLORER_TEXT = `View on Solana Explorer (${GUARD_CLUSTER})`;
const SPRING = { type: "spring", stiffness: 380, damping: 32 } as const;

type Tone = "neutral" | "good" | "bad" | "default";

const PLAN_STATUS: Record<AutoPlanStatus, { label: string; tone: Tone }> = {
  awaiting_signature: { label: "Waiting for your signature", tone: "default" },
  active: { label: "Active", tone: "good" },
  paused: { label: "Paused", tone: "default" },
  completed: { label: "Completed", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  expired: { label: "Ended", tone: "neutral" },
  permission_removed: { label: "Permission removed", tone: "neutral" },
};

const PART_STATUS: Record<AutoPartStatus, { label: string; tone: Tone }> = {
  scheduled: { label: "Scheduled", tone: "neutral" },
  executing: { label: "Selling…", tone: "default" },
  done: { label: "Sold", tone: "good" },
  waiting_price: { label: "Waiting for price", tone: "default" },
  failed: { label: "Failed", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "neutral" },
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

// ---- Small shared pieces ----

/** The status label every auto exit screen carries. */
export function GuardBadge({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={cn("gap-1.5", className)}>
      <ShieldCheck aria-hidden />
      Guard live on devnet, mainnet launch pending
    </Badge>
  );
}

function ExplorerLink({ href, children }: { href: string; children?: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
    >
      {children ?? EXPLORER_TEXT}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

function ProgramLink({ data }: { data: AutoMode }) {
  const id = data.programId ?? EXIT_GUARD_PROGRAM_ID;
  if (!id) return null;
  return (
    <ExplorerLink href={explorerAccount(id, "guard")}>
      Program {shortAddress(id)} ({GUARD_CLUSTER})
    </ExplorerLink>
  );
}

function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="m-0 flex items-start gap-1.5 text-[13px] text-bad">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md border px-3 py-2.5 text-[13px] leading-5",
        tone === "warn"
          ? "border-warn/30 bg-warn/10 text-foreground"
          : "border-border bg-surface-2 text-muted-foreground",
      )}
    >
      {tone === "warn" ? (
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
      ) : (
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      )}
      <div>{children}</div>
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="m-0 text-[13px] leading-5 text-muted-foreground">{children}</p>;
}

function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-foreground">
        {label}
      </label>
      {children}
      {hint && <span className="text-xs text-faint">{hint}</span>}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <dl className="m-0 flex flex-col gap-2 text-[13px]">{children}</dl>;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="m-0 text-right tabular-nums">{children}</dd>
    </div>
  );
}

function Checkbox({
  checked,
  disabled,
  onChange,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary"
      />
      <label htmlFor={id} className="cursor-pointer text-[13px] leading-5 text-foreground">
        {children}
      </label>
    </div>
  );
}

const selectClass =
  "h-12 w-full rounded-md border border-input bg-surface px-3 text-[15px] text-foreground outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-50";

function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-md border border-bad/30 bg-bad/10 px-3 py-2.5 text-[13px] text-bad"
    >
      <span>{message}</span>
      {onRetry && (
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function LoadingBlock() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-3">
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}

/** Auto mode refuses (503) when the guard is not deployed on the guard cluster. */
function DisabledNotice({ data }: { data: AutoMode }) {
  return (
    <Notice tone="warn">
      <p className="m-0 font-semibold text-foreground">Auto exit is off right now</p>
      <p className="m-0 mt-0.5">
        {data.disabledReason ??
          `The exit guard is not available on ${GUARD_CLUSTER} at the moment. Nothing was changed, and your tokens stay in your wallet.`}
      </p>
    </Notice>
  );
}

/** Shown when /me routes need a session: same wallet-message sign-in as the account page. */
export function AutoSignIn({ session }: { session: Session }) {
  const { state, address, signIn, error } = session;
  if (state.status === "checking") return <LoadingBlock />;
  const signing = state.status === "signing-in";
  return (
    <div className="flex flex-col gap-3">
      <Hint>
        Auto exit is tied to your account. Sign a message to prove you own{" "}
        {address ? (
          <code className="rounded-sm bg-surface-2 px-1 py-0.5 text-xs">
            {shortAddress(address)}
          </code>
        ) : (
          "this wallet"
        )}
        . It is free and sends no transaction.
      </Hint>
      <Button variant="secondary" size="lg" onClick={signIn} disabled={signing || !address}>
        {signing && <Loader2 className="animate-spin" aria-hidden />}
        {signing ? "Waiting for wallet…" : "Sign in with wallet"}
      </Button>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

/** "Auto exit" on the token exit page: notice, plan form, and this token's plans. */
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
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="m-0 text-base font-semibold tracking-tight">Auto exit</h2>
          <Link
            href="/plans"
            className="inline-flex items-center text-[13px] text-primary underline-offset-4 hover:underline"
          >
            All plans
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
        <div>
          <GuardBadge />
        </div>
        <Hint>
          Sell {token.symbol} in parts while you are away. Each part sells only at or above the
          lowest price you set, and you can cancel any time.
        </Hint>
      </div>
      {signedOut ? (
        <AutoSignIn session={session} />
      ) : auto.error && !auto.data ? (
        <ErrorBlock message={auto.error} onRetry={auto.reload} />
      ) : !auto.data || auto.data === "signed-out" ? (
        <LoadingBlock />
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
    <div className="flex flex-col gap-4">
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
        <DisabledNotice data={data} />
      ) : livePlan ? (
        <Hint>{token.symbol} already has a plan. Cancel it to set up a different one.</Hint>
      ) : !data.noticeAcceptedAt ? (
        <AutoNotice data={data} symbol={token.symbol} onAccepted={reload} />
      ) : balance.sellableAmount <= 0 ? (
        <Hint>There is no {token.symbol} you can sell right now.</Hint>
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
    <div className="flex flex-col gap-4 rounded-md border border-warn/30 bg-warn/5 p-4">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        <h3 className="m-0 text-[15px] font-semibold">This program has not been audited</h3>
      </div>
      <Hint>
        Auto exit uses an on-chain program that no outside firm has reviewed. Bugs in it could cost
        you tokens. <ProgramLink data={data} />
      </Hint>

      <div className="flex flex-col gap-2">
        <p className="m-0 text-[13px] font-medium">
          When you start a plan, you give it permission to sell:
        </p>
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px] leading-5 text-muted-foreground">
          <li>up to your plan size of this one token ({symbol}), and nothing else;</li>
          <li>each part only at or above the lowest price per part you set;</li>
          <li>only until the end date you set.</li>
        </ul>
      </div>

      <Hint>
        The program enforces the lowest prices, the plan size and the end date. When each part sells
        is decided by our server. If its key were ever misused, unsold parts could be sold before
        their time, but still never below their lowest price. Cancelling in the app stops our server
        at once; approving the closing transaction also removes the permission on Solana.
      </Hint>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px] leading-5 text-muted-foreground">
        <li>You can cancel a plan or remove the permission at any time.</li>
        <li>
          Our server&apos;s key
          {data.executor ? (
            <>
              {" "}
              (
              <code className="rounded-sm bg-surface-2 px-1 py-0.5 text-xs">
                {shortAddress(data.executor)}
              </code>
              )
            </>
          ) : null}{" "}
          pays the network fees and sends each sale.
        </li>
        <li>Proceeds go to your own {data.outputSymbol} account.</li>
      </ul>

      <Checkbox checked={ticked} onChange={setTicked}>
        I understand the program is not audited and what it can do.
      </Checkbox>
      <Button size="lg" disabled={!ticked || busy} onClick={accept}>
        {busy && <Loader2 className="animate-spin" aria-hidden />}
        {busy ? "Saving…" : "Continue"}
      </Button>
      {error && <ErrorText>{error}</ErrorText>}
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
  const uid = useId();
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

  const sizeId = `${uid}-size`;
  const countId = `${uid}-count`;
  const spacingId = `${uid}-spacing`;
  const firstId = `${uid}-first`;
  const expiresId = `${uid}-expires`;
  const priceId = `${uid}-price`;

  return (
    <div className="flex flex-col gap-4">
      <h3 className="m-0 text-[15px] font-semibold">New plan</h3>

      <Field
        label={`Plan size limit (most ${token.symbol} it may sell)`}
        htmlFor={sizeId}
        hint={`Available: ${formatAmount(balance.sellableAmount)} ${token.symbol}`}
        error={
          sizeRaw === null && size.trim() !== ""
            ? "Enter an amount like 12.5"
            : tooMuch
              ? "That is more than you can sell."
              : tooSmall
                ? `Too small to split into ${count} parts.`
                : null
        }
      >
        <div className="flex gap-2">
          <Input
            id={sizeId}
            inputMode="decimal"
            value={size}
            disabled={locked}
            onChange={(e) => setSize(e.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={locked}
            onClick={() => setSize(fromRawAmount(balance.sellableRawAmount, decimals))}
          >
            Max
          </Button>
        </div>
      </Field>

      <Field
        label={`Lowest price per part (USDC per ${token.symbol})`}
        htmlFor={priceId}
        hint={`Current CoinGecko price, for reference only: ${formatPrice(token.priceUsd)}`}
        error={
          priceAll.trim() !== "" && parsePrice(priceAll) === null
            ? "Enter a price above 0, like 0.0012"
            : null
        }
      >
        <Input
          id={priceId}
          inputMode="decimal"
          value={priceAll}
          disabled={locked}
          onChange={(e) => setPriceAll(e.target.value)}
        />
      </Field>
      {count > 1 && (
        <Checkbox checked={editEach} disabled={locked} onChange={setEditEach}>
          Set a different lowest price for each part
        </Checkbox>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Number of parts" htmlFor={countId}>
          <select
            id={countId}
            className={selectClass}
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
        </Field>
        {count > 1 && (
          <Field
            label="Every (hours)"
            htmlFor={spacingId}
            error={
              spacing.trim() !== "" && spacingHours === null ? "Enter hours like 4 or 1.5" : null
            }
          >
            <Input
              id={spacingId}
              inputMode="decimal"
              value={spacing}
              disabled={locked}
              onChange={(e) => setSpacing(e.target.value)}
            />
          </Field>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label="First part at"
          htmlFor={firstId}
          error={firstPast ? "This time has passed." : null}
        >
          <div className="flex gap-2">
            <Input
              id={firstId}
              type="datetime-local"
              value={first}
              disabled={locked}
              onChange={(e) => setFirst(e.target.value)}
            />
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={locked}
              onClick={() => setFirst(toLocalInput(Date.now()))}
            >
              Now
            </Button>
          </div>
        </Field>
        <Field
          label="End date (plan stops selling after this)"
          htmlFor={expiresId}
          error={
            expiresTooLate
              ? `Plans can run for at most ${MAX_PLAN_DAYS} days.`
              : expires && lastDue !== null && !expiresOk
                ? `Must be after the last part (${formatTime(lastDue)}).`
                : null
          }
        >
          <Input
            id={expiresId}
            type="datetime-local"
            value={expires}
            disabled={locked}
            onChange={(e) => setExpires(e.target.value)}
          />
        </Field>
      </div>

      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {parts.map((p, i) => (
          <li
            key={i}
            className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3"
          >
            <div className="flex items-center justify-between gap-3 text-[13px]">
              <strong>Part {i + 1}</strong>
              <span className="text-muted-foreground">
                {p.dueMs !== null ? formatTime(p.dueMs) : "—"}
              </span>
            </div>
            <Rows>
              <Row label="Sells">
                {amounts ? `${formatRaw(p.amountRaw, decimals)} ${token.symbol}` : "—"}
              </Row>
              <Row label="Lowest price">{p.lowestPrice ? `${p.lowestPrice} USDC` : "—"}</Row>
              <Row label="Returns at least">
                {p.minOutRaw
                  ? `${formatRaw(p.minOutRaw, data.outputDecimals)} ${data.outputSymbol}`
                  : "—"}
              </Row>
            </Rows>
            {editEach && (
              <Input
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
        <Hint>
          If every part sells, you receive at least{" "}
          <strong className="text-foreground">
            {formatRaw(totalMinOut, data.outputDecimals)} {data.outputSymbol}
          </strong>
          . A part whose price is below its lowest price waits instead of selling.
        </Hint>
      )}

      {!created && (
        <Button size="lg" disabled={!ready || locked} onClick={create}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          {busy ?? "Grant permission & start plan"}
        </Button>
      )}

      {created && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING}
          className="flex flex-col gap-3 rounded-md border border-border-strong bg-surface-2 p-4"
        >
          <p className="m-0 text-[15px] font-semibold">
            Permission to sell: approve in your wallet
          </p>
          <Hint>
            This lets the program sell up to{" "}
            <strong className="text-foreground">
              {formatRaw(created.plan.sizeLimitRaw, created.plan.decimals)} {created.plan.symbol}
            </strong>{" "}
            from your wallet, part by part, never below each part&apos;s lowest price, until{" "}
            {formatTime(created.plan.expiresAt)}. You can cancel or remove the permission at any
            time.
          </Hint>
          <Rows>
            <Row label="Solana network fee">
              {lamportsToSol(created.costs.networkFeeLamports)} SOL
            </Row>
            <Row label="Plan account deposit">
              {lamportsToSol(created.costs.planRentLamports)} SOL
              <span className="text-faint"> (refunded when cancelled)</span>
            </Row>
            {created.costs.accountRentLamports > 0 && (
              <Row label={`New ${data.outputSymbol} account deposit`}>
                {lamportsToSol(created.costs.accountRentLamports)} SOL
              </Row>
            )}
          </Rows>
          {!signTransaction && (
            <ErrorText>
              This wallet can&apos;t sign transactions for apps. Connect another wallet.
            </ErrorText>
          )}
          <Button size="lg" disabled={busy !== null || !signTransaction} onClick={approve}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            {busy ?? (landed ? "Try starting the plan again" : "Approve in wallet")}
          </Button>
          {!landed && (
            <Button variant="ghost" disabled={busy !== null} onClick={discard}>
              Don&apos;t start this plan
            </Button>
          )}
        </motion.div>
      )}

      {signature && (
        <p className="m-0 text-[13px]">
          <ExplorerLink href={explorerTx(signature, "guard")} />
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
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

  const working = busy !== null;

  return (
    <div className="flex flex-col gap-4 rounded-md border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {showToken ? (
            <Link
              href={`/exit/${encodeURIComponent(plan.mint)}`}
              className="inline-flex items-center text-[15px] font-semibold text-foreground hover:underline"
            >
              {plan.symbol}
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
            </Link>
          ) : (
            <span className="text-[15px] font-semibold">Plan for {plan.symbol}</span>
          )}
          <div className="text-xs text-faint">Started {formatTime(plan.createdAt)}</div>
        </div>
        <Badge variant={status.tone}>{status.label}</Badge>
      </div>
      {plan.statusReason && <Notice>{plan.statusReason}</Notice>}

      <Rows>
        <Row label="Sold">
          {formatRaw(plan.soldRaw, plan.decimals)} of {formatRaw(plan.sizeLimitRaw, plan.decimals)}{" "}
          {plan.symbol}
        </Row>
        <Row label="Received">
          {formatRaw(plan.receivedRaw, outputDecimals)} {outputSymbol}
        </Row>
        <Row label="Ends">{formatTime(plan.expiresAt)}</Row>
        <Row label="Pool liquidity at start">{formatUsdCompact(plan.liquidityBaselineUsd)}</Row>
        <Row label="Plan account">
          <ExplorerLink href={explorerAccount(plan.planAddress, "guard")}>
            {shortAddress(plan.planAddress)} · {EXPLORER_TEXT}
          </ExplorerLink>
        </Row>
      </Rows>

      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {plan.parts.map((part) => {
          const ps = PART_STATUS[part.status];
          return (
            <li
              key={part.index}
              className="flex flex-col gap-2 rounded-md border border-border bg-background p-3"
            >
              <div className="flex items-center justify-between gap-3 text-[13px]">
                <strong>Part {part.index + 1}</strong>
                <Badge variant={ps.tone}>{ps.label}</Badge>
              </div>
              <Rows>
                <Row label={part.executedAt ? "Sold at" : "Due"}>
                  {formatTime(part.executedAt ?? part.dueAt)}
                </Row>
                <Row label="Amount">
                  {formatRaw(part.amountRaw, plan.decimals)} {plan.symbol}
                </Row>
                <Row label="Lowest price">{part.lowestPrice} USDC</Row>
                <Row label={part.outRaw ? "Received" : "Returns at least"}>
                  {formatRaw(part.outRaw ?? part.minOutRaw, outputDecimals)} {outputSymbol}
                </Row>
                {part.signature && (
                  <Row label="Transaction">
                    <ExplorerLink href={explorerTx(part.signature, "guard")} />
                  </Row>
                )}
              </Rows>
              {part.lastError && part.status !== "done" && (
                <p className="m-0 text-xs text-faint">
                  {part.lastError}
                  {part.attempts > 1 ? ` (${part.attempts} attempts)` : ""}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      {(canCancel || canClose || canRevoke) && (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <div className="flex flex-col gap-1.5 text-xs leading-5 text-faint">
            {canCancel && (
              <p className="m-0">
                Cancel plan stops our server from selling right away. The plan and its permission
                stay on Solana until you approve closing them in your wallet, which also returns the
                deposit.
              </p>
            )}
            {canResume && (
              <p className="m-0">
                Resume sells the remaining parts again, with pool liquidity measured from now.
              </p>
            )}
            {canClose && (
              <p className="m-0">
                Close plan removes the plan account from Solana and returns its deposit. You need
                this before starting a new plan for {plan.symbol}.
              </p>
            )}
            {canRevoke && (
              <p className="m-0">
                Remove permission takes back the program&apos;s permission to move your{" "}
                {plan.symbol} in one tap and stops every plan for it.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canResume && (
              <Button disabled={working} onClick={resume}>
                Resume plan
              </Button>
            )}
            {canCancel && (
              <Button variant="secondary" disabled={working} onClick={cancel}>
                Cancel plan
              </Button>
            )}
            {canClose && (
              <Button variant="secondary" disabled={working} onClick={cancel}>
                Close plan
              </Button>
            )}
            {canRevoke && (
              <Button variant="destructive" disabled={working} onClick={revoke}>
                <ShieldOff aria-hidden />
                Remove permission
              </Button>
            )}
          </div>
        </div>
      )}

      {busy && (
        <p role="status" className="m-0 flex items-center gap-2 text-[13px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          {busy}
        </p>
      )}
      {note && <p className="m-0 text-[13px]">{note}</p>}
      {signature && (
        <p className="m-0 text-[13px]">
          <ExplorerLink href={explorerTx(signature, "guard")} />
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

/** All of the user's plans, for /plans. */
export function PlansScreen({ wallet }: { wallet: string }) {
  const { session, auto } = useAutoMode(wallet);
  const signedOut = session.state.status !== "signed-in" || auto.data === "signed-out";

  if (signedOut) {
    return (
      <Card className="flex flex-col gap-3 p-5">
        <h2 className="m-0 text-base font-semibold">Sign in</h2>
        <AutoSignIn session={session} />
      </Card>
    );
  }
  if (auto.error && !auto.data) return <ErrorBlock message={auto.error} onRetry={auto.reload} />;
  if (!auto.data || auto.data === "signed-out") {
    return (
      <Card className="p-5">
        <LoadingBlock />
      </Card>
    );
  }

  const data = auto.data;
  const plans = [...data.plans].sort((a, b) => {
    const live = Number(LIVE.includes(b.status)) - Number(LIVE.includes(a.status));
    return live || b.createdAt.localeCompare(a.createdAt);
  });

  return (
    <div className="flex flex-col gap-4">
      {!data.enabled && <DisabledNotice data={data} />}
      <p className="m-0 flex flex-wrap items-center gap-x-2 text-xs text-faint">
        <ProgramLink data={data} />
        <span aria-hidden>·</span>
        <span>not audited</span>
      </p>
      {plans.length === 0 ? (
        <Card className="flex flex-col gap-1 p-5">
          <h2 className="m-0 text-base font-semibold">No plans yet</h2>
          <Hint>
            Open a token from{" "}
            <Link href="/exit" className="text-primary underline-offset-4 hover:underline">
              Exit
            </Link>{" "}
            to set up a plan.
          </Hint>
        </Card>
      ) : (
        plans.map((plan) => (
          <Card key={plan.id} className="p-2">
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
    </div>
  );
}
