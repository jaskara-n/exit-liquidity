"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState } from "react";

import {
  api,
  ApiError,
  type AlertSettings,
  type NotificationItem,
  type StopLoss,
  type ValuedHolding,
} from "@/lib/api";
import { digestHourOptions } from "@/lib/digest-hour";
import { formatUsd } from "@/lib/format";
import { subscriptionBody, urlBase64ToUint8Array } from "@/lib/push";
import { cn } from "@/lib/utils";

import { CoinGeckoAttribution } from "./attribution";
import { ConnectPrompt } from "./connect-prompt";
import { InstallApp, isIos, isStandalone } from "./pwa";
import { ErrorNote, PageHead } from "./real-value";
import { SignInGate } from "./sign-in-gate";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Skeleton } from "./ui/misc";
import { useApi } from "./use-api";
import { useWalletSession } from "./use-wallet-session";

const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-input bg-surface px-3 text-sm text-foreground placeholder:text-faint transition-colors outline-none focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-50";

export function AlertsScreen() {
  const session = useWalletSession();
  const signedIn = session.state.status === "signed-in";

  return (
    <div className="grid gap-4">
      <PageHead title="Alerts">
        <p className="m-0 text-sm text-muted-foreground">
          Push notifications and the events that trigger them.
        </p>
      </PageHead>
      {!session.address ? (
        <ConnectPrompt title="Connect to set up alerts">
          Alerts are tied to your wallet account.
        </ConnectPrompt>
      ) : !signedIn ? (
        <Card>
          <CardHeader>
            <CardTitle>Sign in</CardTitle>
          </CardHeader>
          <CardContent>
            <SignInGate session={session} what="Alerts" />
          </CardContent>
        </Card>
      ) : (
        <SignedInAlerts key={session.address} address={session.address} />
      )}
    </div>
  );
}

function SignedInAlerts({ address }: { address: string }) {
  return (
    <>
      <PushCard />
      <SettingsCard address={address} />
      <NotificationsCard />
      <CoinGeckoAttribution />
    </>
  );
}

/* ---------------- Push on this device ---------------- */

type PushState =
  | { kind: "checking" }
  | { kind: "unsupported" }
  | { kind: "ios-install" }
  | { kind: "denied" }
  | { kind: "off" }
  | { kind: "on" };

async function currentPushState(): Promise<PushState> {
  const capable =
    "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!capable)
    return isIos() && !isStandalone() ? { kind: "ios-install" } : { kind: "unsupported" };
  if (Notification.permission === "denied") return { kind: "denied" };
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  return subscription && Notification.permission === "granted" ? { kind: "on" } : { kind: "off" };
}

function PushCard() {
  const [state, setState] = useState<PushState>({ kind: "checking" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    currentPushState()
      .then((s) => !cancelled && setState(s))
      .catch(() => !cancelled && setState({ kind: "unsupported" }));
    return () => {
      cancelled = true;
    };
  }, []);

  async function enable() {
    setBusy(true);
    setMessage(null);
    try {
      const { publicKey } = await api.pushPublicKey();
      if (!publicKey) {
        setMessage("Push is turned off on the server.");
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? { kind: "denied" } : { kind: "off" });
        if (permission !== "denied") setMessage("Notification permission was not granted.");
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      const body = subscriptionBody(subscription.toJSON());
      if (!body) {
        setMessage("This browser returned an incomplete push subscription.");
        return;
      }
      await api.savePushSubscription(body);
      setState({ kind: "on" });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not turn on push");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMessage(null);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await api.deletePushSubscription(subscription.endpoint);
        await subscription.unsubscribe();
      }
      setState({ kind: "off" });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not turn off push");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Push on this device</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {state.kind === "checking" && (
          <Skeleton aria-busy="true" aria-label="Loading" className="h-10 w-full" />
        )}
        {state.kind === "unsupported" && (
          <p className="m-0 text-sm text-muted-foreground">
            This browser does not support push notifications.
          </p>
        )}
        {state.kind === "ios-install" && (
          <p className="m-0 text-sm text-muted-foreground">
            On iPhone and iPad, push notifications work only in the installed app.
          </p>
        )}
        {state.kind === "denied" && (
          <p className="m-0 text-sm text-muted-foreground">
            Notifications are blocked for this site in the browser settings.
          </p>
        )}
        {(state.kind === "off" || state.kind === "on") && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm text-muted-foreground">
              {state.kind === "on" ? "Push is on for this device." : "Push is off for this device."}
            </p>
            {state.kind === "on" ? (
              <Button variant="secondary" onClick={disable} disabled={busy}>
                {busy ? "Working…" : "Turn off on this device"}
              </Button>
            ) : (
              <Button onClick={enable} disabled={busy}>
                {busy ? "Working…" : "Turn on push on this device"}
              </Button>
            )}
          </div>
        )}
        {message && (
          <p role="alert" className="m-0 text-[13px] text-bad">
            {message}
          </p>
        )}
        <InstallApp />
      </CardContent>
    </Card>
  );
}

/* ---------------- Alert settings ---------------- */

interface Draft {
  liquidityPulled: boolean;
  poolMoved: boolean;
  poolMovePct: string;
  whaleSells: boolean;
  whaleMinUsd: string;
  dailyDigest: boolean;
  digestHourUtc: number;
  /** mint -> dollar threshold as typed. Empty = no stop-loss. */
  stopLosses: Record<string, string>;
}

function toDraft(s: AlertSettings): Draft {
  return {
    liquidityPulled: s.liquidityPulled,
    poolMoved: s.poolMoved,
    poolMovePct: String(s.poolMovePct),
    whaleSells: s.whaleSells,
    whaleMinUsd: String(s.whaleMinUsd),
    dailyDigest: s.dailyDigest,
    digestHourUtc: s.digestHourUtc,
    stopLosses: Object.fromEntries(s.stopLosses.map((l) => [l.mint, String(l.belowUsd)])),
  };
}

function parsePositive(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function SettingsCard({ address }: { address: string }) {
  const settings = useApi(`alerts:${address}`, () => api.alerts());
  const holdings = useApi(`alerts-holdings:${address}`, () => api.realValue(address));

  if (settings.error && !settings.data) {
    return <ErrorNote message={settings.error} onRetry={settings.reload} />;
  }
  if (!settings.data) {
    return (
      <Card>
        <CardContent>
          <Skeleton aria-busy="true" aria-label="Loading" className="h-[420px] w-full" />
        </CardContent>
      </Card>
    );
  }
  return (
    <SettingsForm
      initial={settings.data}
      holdings={holdings.data?.holdings ?? null}
      holdingsError={holdings.error}
    />
  );
}

function SettingsForm({
  initial,
  holdings,
  holdingsError,
}: {
  initial: AlertSettings;
  holdings: ValuedHolding[] | null;
  holdingsError: string | null;
}) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(() => toDraft(initial));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const hourId = useId();

  const offset = useMemo(() => new Date().getTimezoneOffset(), []);
  const hours = useMemo(() => digestHourOptions(offset), [offset]);

  // Stop-loss rows: tracked holdings, plus any saved stop-loss on a token no longer listed.
  const rows = useMemo(() => {
    const list: { mint: string; symbol: string; realUsd: number | null }[] = (holdings ?? []).map(
      (h) => ({ mint: h.mint, symbol: h.symbol, realUsd: h.ifSoldNowUsd }),
    );
    for (const l of saved.stopLosses) {
      if (!list.some((r) => r.mint === l.mint)) {
        list.push({ mint: l.mint, symbol: l.symbol, realUsd: null });
      }
    }
    return list;
  }, [holdings, saved.stopLosses]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  async function save() {
    setMessage(null);
    const poolMovePct = parsePositive(draft.poolMovePct);
    const whaleMinUsd = parsePositive(draft.whaleMinUsd);
    if (poolMovePct === null)
      return setMessage({ tone: "bad", text: "Pool move percent must be above 0." });
    if (whaleMinUsd === null)
      return setMessage({ tone: "bad", text: "Whale minimum must be above $0." });
    const stopLosses: StopLoss[] = [];
    for (const row of rows) {
      const text = draft.stopLosses[row.mint] ?? "";
      if (text.trim() === "") continue;
      const belowUsd = parsePositive(text);
      if (belowUsd === null) {
        return setMessage({ tone: "bad", text: `Stop-loss for ${row.symbol} must be above $0.` });
      }
      stopLosses.push({ mint: row.mint, symbol: row.symbol, belowUsd });
    }
    setBusy(true);
    try {
      const result = await api.saveAlerts({
        liquidityPulled: draft.liquidityPulled,
        poolMoved: draft.poolMoved,
        poolMovePct,
        whaleSells: draft.whaleSells,
        whaleMinUsd,
        dailyDigest: draft.dailyDigest,
        digestHourUtc: draft.digestHourUtc,
        stopLosses,
      });
      setSaved(result);
      setDraft(toDraft(result));
      setMessage({ tone: "ok", text: "Saved." });
    } catch (e) {
      const text = e instanceof ApiError || e instanceof Error ? e.message : "Could not save";
      setMessage({ tone: "bad", text });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Alert settings</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid divide-y divide-border">
          <Toggle
            label="Liquidity pulled"
            hint="The pools of a token you hold lose more than 30% of their liquidity, or it is no longer priced."
            checked={draft.liquidityPulled}
            onChange={(v) => set({ liquidityPulled: v })}
          />
          <Toggle
            label="Pool moved"
            hint="The price in a token's deepest pool moves by at least this percent within an hour."
            checked={draft.poolMoved}
            onChange={(v) => set({ poolMoved: v })}
          >
            <NumberField
              label="Percent"
              suffix="%"
              value={draft.poolMovePct}
              onChange={(v) => set({ poolMovePct: v })}
            />
          </Toggle>
          <Toggle
            label="Whales selling"
            hint="A large holder sells a token you hold, at or above this size."
            checked={draft.whaleSells}
            onChange={(v) => set({ whaleSells: v })}
          >
            <NumberField
              label="Minimum sale"
              prefix="$"
              value={draft.whaleMinUsd}
              onChange={(v) => set({ whaleMinUsd: v })}
            />
          </Toggle>
          <Toggle
            label="Daily digest"
            hint="One summary a day. The time is shown in your local time and stored as UTC."
            checked={draft.dailyDigest}
            onChange={(v) => set({ dailyDigest: v })}
          >
            <div className="grid gap-1.5">
              <label htmlFor={hourId} className="text-[13px] font-medium text-muted-foreground">
                Send at (your time)
              </label>
              <select
                id={hourId}
                className={inputClass}
                value={draft.digestHourUtc}
                onChange={(e) => set({ digestHourUtc: Number(e.target.value) })}
              >
                {hours.map((h) => (
                  <option key={h.utcHour} value={h.utcHour}>
                    {h.label}
                  </option>
                ))}
              </select>
            </div>
          </Toggle>
        </div>

        <div className="grid gap-3">
          <div className="grid gap-1">
            <h3 className="m-0 text-[15px] font-semibold tracking-tight">
              Stop-loss on real value
            </h3>
            <p className="m-0 text-[13px] text-muted-foreground">
              Alert me when the real value of a token falls below a dollar amount. Real value is
              what selling it now would return.
            </p>
          </div>
          {holdingsError && !holdings && (
            <p role="alert" className="m-0 text-[13px] text-bad">
              {holdingsError}
            </p>
          )}
          {!holdings && !holdingsError && (
            <Skeleton aria-busy="true" aria-label="Loading" className="h-14 w-full" />
          )}
          {rows.length === 0 && holdings && (
            <p className="m-0 text-[13px] text-muted-foreground">
              No tokens CoinGecko tracks in this wallet.
            </p>
          )}
          <ul className="m-0 grid list-none gap-2 p-0">
            {rows.map((row) => (
              <li
                key={row.mint}
                className="flex items-center justify-between gap-3 rounded-md bg-surface px-3 py-2"
              >
                <div className="grid min-w-0">
                  <strong className="truncate text-[15px] font-semibold">{row.symbol}</strong>
                  <span className="text-[13px] text-muted-foreground">
                    {row.realUsd === null
                      ? "real value unavailable"
                      : `now ${formatUsd(row.realUsd)}`}
                  </span>
                </div>
                <NumberField
                  label={`${row.symbol} stop-loss below`}
                  hideLabel
                  prefix="$"
                  placeholder="Off"
                  className="w-32"
                  value={draft.stopLosses[row.mint] ?? ""}
                  onChange={(v) => set({ stopLosses: { ...draft.stopLosses, [row.mint]: v } })}
                />
              </li>
            ))}
          </ul>
        </div>

        <div className="flex items-center justify-between gap-3">
          <span
            className={cn("text-[13px]", message?.tone === "bad" ? "text-bad" : "text-good")}
            role={message?.tone === "bad" ? "alert" : "status"}
          >
            {message?.text ?? ""}
          </span>
          <Button onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save settings"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
  children,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="grid gap-3 py-3 first:pt-0 last:pb-0">
      <label className="flex cursor-pointer items-start justify-between gap-4">
        <span className="grid gap-0.5">
          <span className="text-[15px] font-medium">{label}</span>
          <span className="text-[13px] text-muted-foreground">{hint}</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span
          aria-hidden
          className="relative mt-0.5 h-6 w-11 shrink-0 rounded-full bg-surface-3 transition-colors duration-150 after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-foreground after:transition-transform after:duration-150 after:ease-spring after:content-[''] peer-checked:bg-primary peer-checked:after:translate-x-5 peer-checked:after:bg-primary-foreground peer-focus-visible:ring-3 peer-focus-visible:ring-ring/40"
        />
      </label>
      {children && checked && <div>{children}</div>}
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  prefix,
  suffix,
  placeholder,
  hideLabel,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  prefix?: string;
  suffix?: string;
  placeholder?: string;
  hideLabel?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("grid gap-1.5", className)}>
      <label
        htmlFor={id}
        className={hideLabel ? "sr-only" : "text-[13px] font-medium text-muted-foreground"}
      >
        {label}
      </label>
      <div className="flex items-center gap-2">
        {prefix && <span className="text-sm text-muted-foreground">{prefix}</span>}
        <input
          id={id}
          className={inputClass}
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
        />
        {suffix && <span className="text-sm text-muted-foreground">{suffix}</span>}
      </div>
    </div>
  );
}

/* ---------------- Recent notifications ---------------- */

function NotificationsCard() {
  const state = useApi("notifications", () => api.notifications(50), 60_000);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent notifications</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {state.error && !state.data && <ErrorNote message={state.error} onRetry={state.reload} />}
        {!state.data && !state.error && (
          <Skeleton aria-busy="true" aria-label="Loading" className="h-[180px] w-full" />
        )}
        {state.data?.items.length === 0 && (
          <p className="m-0 text-sm text-muted-foreground">No notifications yet.</p>
        )}
        {state.data && state.data.items.length > 0 && (
          <ul className="m-0 grid list-none gap-2 p-0">
            {state.data.items.map((n) => (
              <NotificationRow key={n.id} item={n} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function NotificationRow({ item }: { item: NotificationItem }) {
  const rowClass = "block rounded-md bg-surface px-3 py-2.5 transition-colors";
  const body = (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[15px] font-medium">{item.title}</span>
        <time className="shrink-0 text-[12px] text-faint" dateTime={item.createdAt}>
          {new Date(item.createdAt).toLocaleString([], {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </div>
      <div className="text-[13px] text-muted-foreground">{item.body}</div>
    </>
  );
  if (item.url?.startsWith("/")) {
    return (
      <li>
        <Link href={item.url} className={cn(rowClass, "hover:bg-surface-2")}>
          {body}
        </Link>
      </li>
    );
  }
  if (item.url && /^https?:\/\//.test(item.url)) {
    return (
      <li>
        <a
          href={item.url}
          className={cn(rowClass, "hover:bg-surface-2")}
          target="_blank"
          rel="noreferrer"
        >
          {body}
        </a>
      </li>
    );
  }
  return (
    <li>
      <div className={rowClass}>{body}</div>
    </li>
  );
}
