"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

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

import { ConnectPrompt } from "./connect-prompt";
import { InstallApp, isIos, isStandalone } from "./pwa";
import { SignInGate } from "./sign-in-gate";
import { Attribution, Card, ErrorNote, Skeleton } from "./ui";
import { useApi } from "./use-api";
import { useWalletSession } from "./use-wallet-session";

export function AlertsScreen() {
  const session = useWalletSession();
  const signedIn = session.state.status === "signed-in";

  return (
    <>
      <div className="page-head">
        <h1>Alerts</h1>
        <p className="muted">Push notifications and the events that trigger them.</p>
      </div>
      {!session.address ? (
        <ConnectPrompt title="Connect to set up alerts">
          Alerts are tied to your wallet account.
        </ConnectPrompt>
      ) : !signedIn ? (
        <Card>
          <h2>Sign in</h2>
          <SignInGate session={session} what="Alerts" />
        </Card>
      ) : (
        <SignedInAlerts key={session.address} address={session.address} />
      )}
    </>
  );
}

function SignedInAlerts({ address }: { address: string }) {
  return (
    <>
      <PushCard />
      <SettingsCard address={address} />
      <NotificationsCard />
      <Attribution />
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
      <h2>Push on this device</h2>
      {state.kind === "checking" && <Skeleton lines={2} />}
      {state.kind === "unsupported" && (
        <p className="muted">This browser does not support push notifications.</p>
      )}
      {state.kind === "ios-install" && (
        <>
          <p className="muted">
            On iPhone and iPad, push notifications work only in the installed app.
          </p>
        </>
      )}
      {state.kind === "denied" && (
        <p className="muted">Notifications are blocked for this site in the browser settings.</p>
      )}
      {(state.kind === "off" || state.kind === "on") && (
        <div className="row">
          <p className="muted push-status">
            {state.kind === "on" ? "Push is on for this device." : "Push is off for this device."}
          </p>
          {state.kind === "on" ? (
            <button className="button secondary" onClick={disable} disabled={busy}>
              {busy ? "Working…" : "Turn off on this device"}
            </button>
          ) : (
            <button className="button" onClick={enable} disabled={busy}>
              {busy ? "Working…" : "Turn on push on this device"}
            </button>
          )}
        </div>
      )}
      {message && <p className="error small">{message}</p>}
      <InstallApp />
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
        <Skeleton lines={6} />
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
      <h2>Alert settings</h2>
      <div className="alert-list">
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
          <label className="field">
            <span className="label">Send at (your time)</span>
            <select
              className="input"
              value={draft.digestHourUtc}
              onChange={(e) => set({ digestHourUtc: Number(e.target.value) })}
            >
              {hours.map((h) => (
                <option key={h.utcHour} value={h.utcHour}>
                  {h.label}
                </option>
              ))}
            </select>
          </label>
        </Toggle>
      </div>

      <h3 className="alert-sub">Stop-loss on real value</h3>
      <p className="muted small">
        Alert me when the real value of a token falls below a dollar amount. Real value is what
        selling it now would return.
      </p>
      {holdingsError && !holdings && <p className="error small">{holdingsError}</p>}
      {!holdings && !holdingsError && <Skeleton lines={2} />}
      {rows.length === 0 && holdings && (
        <p className="muted small">No tokens CoinGecko tracks in this wallet.</p>
      )}
      <ul className="stoploss-list">
        {rows.map((row) => (
          <li key={row.mint}>
            <div className="stoploss-name">
              <strong>{row.symbol}</strong>
              <span className="muted small">
                {row.realUsd === null ? "real value unavailable" : `now ${formatUsd(row.realUsd)}`}
              </span>
            </div>
            <NumberField
              label={`${row.symbol} stop-loss below`}
              hideLabel
              prefix="$"
              placeholder="Off"
              value={draft.stopLosses[row.mint] ?? ""}
              onChange={(v) => set({ stopLosses: { ...draft.stopLosses, [row.mint]: v } })}
            />
          </li>
        ))}
      </ul>

      <div className="row alert-save">
        <span className={message?.tone === "bad" ? "error small" : "muted small"} role="status">
          {message?.text ?? ""}
        </span>
        <button className="button" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save settings"}
        </button>
      </div>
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
    <div className="alert-item">
      <label className="alert-toggle">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>
          <span className="alert-title">{label}</span>
          <span className="muted small alert-hint">{hint}</span>
        </span>
      </label>
      {children && checked && <div className="alert-extra">{children}</div>}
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
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  prefix?: string;
  suffix?: string;
  placeholder?: string;
  hideLabel?: boolean;
}) {
  return (
    <label className="field">
      <span className={hideLabel ? "sr-only" : "label"}>{label}</span>
      <span className="number-field">
        {prefix && <span className="muted">{prefix}</span>}
        <input
          className="input"
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
        />
        {suffix && <span className="muted">{suffix}</span>}
      </span>
    </label>
  );
}

/* ---------------- Recent notifications ---------------- */

function NotificationsCard() {
  const state = useApi("notifications", () => api.notifications(50), 60_000);
  return (
    <Card>
      <h2>Recent notifications</h2>
      {state.error && !state.data && <ErrorNote message={state.error} onRetry={state.reload} />}
      {!state.data && !state.error && <Skeleton lines={3} />}
      {state.data?.items.length === 0 && <p className="muted">No notifications yet.</p>}
      {state.data && state.data.items.length > 0 && (
        <ul className="notif-list">
          {state.data.items.map((n) => (
            <NotificationRow key={n.id} item={n} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function NotificationRow({ item }: { item: NotificationItem }) {
  const body = (
    <>
      <div className="notif-top">
        <span className="notif-title">{item.title}</span>
        <time className="faint small" dateTime={item.createdAt}>
          {new Date(item.createdAt).toLocaleString([], {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </div>
      <div className="muted small">{item.body}</div>
    </>
  );
  if (item.url?.startsWith("/")) {
    return (
      <li>
        <Link href={item.url} className="notif">
          {body}
        </Link>
      </li>
    );
  }
  if (item.url && /^https?:\/\//.test(item.url)) {
    return (
      <li>
        <a href={item.url} className="notif" target="_blank" rel="noreferrer">
          {body}
        </a>
      </li>
    );
  }
  return (
    <li>
      <div className="notif">{body}</div>
    </li>
  );
}
