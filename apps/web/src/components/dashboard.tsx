"use client";

import { Bell, Bot, Eraser, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";

import { api, type Token, type WatchlistItem } from "@/lib/api";
import { formatPrice, formatUsdCompact, shortAddress } from "@/lib/format";

import { CoinGeckoAttribution } from "./attribution";
import { NavRow } from "./nav-row";
import { InstallApp } from "./pwa";
import { PageHead, TokenAvatar } from "./real-value";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/misc";
import { useWalletSession } from "./use-wallet-session";

const code = "rounded-sm bg-surface-2 px-1.5 py-0.5 font-mono text-[12px] break-all";

export function Dashboard() {
  const session = useWalletSession();
  const signedIn = session.state.status === "signed-in";

  return (
    <>
      <PageHead title="Account" />
      <AccountCard session={session} />
      {signedIn && (
        <NavRow
          href="/alerts"
          icon={Bell}
          title="Alerts"
          description="Push notifications, stop-losses and the daily digest."
        />
      )}
      <InstallApp />
      {signedIn && (
        <NavRow
          href="/plans"
          icon={Bot}
          title="Auto mode plans"
          description="Your plans, their parts, and permission controls."
        />
      )}
      {signedIn && (
        <NavRow
          href="/cleanup"
          icon={Eraser}
          title="Clean up"
          description="Close empty and dead token accounts to get SOL back."
        />
      )}
      <TokenLookup signedIn={signedIn} />
      {signedIn && <Watchlist key={session.address} />}
      <CoinGeckoAttribution />
    </>
  );
}

function AccountCard({ session }: { session: ReturnType<typeof useWalletSession> }) {
  const { state, error, signIn, signOut, address } = session;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Account</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {state.status === "disconnected" && (
          <p className="m-0 text-sm text-muted-foreground">
            Connect a Solana wallet. Your wallet is your account: no sign-up, no email.
          </p>
        )}
        {state.status === "checking" && (
          <p className="m-0 text-sm text-muted-foreground">Checking session…</p>
        )}
        {(state.status === "needs-sign-in" || state.status === "signing-in") && address && (
          <>
            <p className="m-0 text-sm text-muted-foreground">
              Sign a message to prove you own <code className={code}>{shortAddress(address)}</code>.
              It is free and sends no transaction.
            </p>
            <Button onClick={signIn} disabled={state.status === "signing-in"}>
              {state.status === "signing-in" ? "Waiting for wallet…" : "Sign in with wallet"}
            </Button>
          </>
        )}
        {state.status === "signed-in" && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid min-w-0 gap-1">
              <div className="text-[13px] font-medium text-muted-foreground">Signed in as</div>
              <code className={code}>{state.me.address}</code>
              {state.me.solBalance !== null && (
                <div className="text-sm text-muted-foreground">
                  {state.me.solBalance.toFixed(4)} SOL
                </div>
              )}
            </div>
            <Button variant="secondary" onClick={signOut}>
              Sign out
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="m-0 text-[13px] text-bad">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function TokenLookup({ signedIn }: { signedIn: boolean }) {
  const [query, setQuery] = useState("");
  const [token, setToken] = useState<Token | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputId = useId();

  async function lookUp(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setToken(null);
    try {
      setToken(await api.token(query.trim()));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Lookup failed");
    } finally {
      setBusy(false);
    }
  }

  async function watch() {
    if (!token) return;
    try {
      await api.watch(token.address);
      setMessage(`${token.symbol} added to your watchlist.`);
      window.dispatchEvent(new Event("watchlist:changed"));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not add token");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Look up a Solana token</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <form className="flex gap-2" onSubmit={lookUp}>
          <label htmlFor={inputId} className="sr-only">
            Token mint address
          </label>
          <Input
            id={inputId}
            placeholder="Token mint address"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
          <Button type="submit" size="lg" disabled={busy || query.trim().length < 32}>
            {busy ? "Loading…" : "Look up"}
          </Button>
        </form>

        {token && (
          <div className="grid gap-3 rounded-md bg-surface p-4">
            <div className="flex items-center gap-3">
              <TokenAvatar src={token.imageUrl} symbol={token.symbol} size={32} />
              <strong className="text-[15px] font-semibold">{token.name}</strong>
              <span className="text-sm text-muted-foreground">{token.symbol}</span>
            </div>
            <dl className="m-0 grid grid-cols-3 gap-2">
              {[
                ["Price", formatPrice(token.priceUsd)],
                ["Pool liquidity", formatUsdCompact(token.liquidityUsd)],
                ["24h volume", formatUsdCompact(token.volume24hUsd)],
              ].map(([label, value]) => (
                <div key={label} className="grid gap-0.5">
                  <dt className="text-[12px] text-faint">{label}</dt>
                  <dd className="m-0 text-[15px] font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
            {signedIn && (
              <Button variant="secondary" onClick={watch}>
                Add to watchlist
              </Button>
            )}
          </div>
        )}
        {message && (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            {message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Watchlist() {
  const [items, setItems] = useState<WatchlistItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .watchlist()
      .then((r) => setItems(r.items))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load watchlist"));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener("watchlist:changed", load);
    return () => window.removeEventListener("watchlist:changed", load);
  }, [load]);

  async function remove(tokenAddress: string) {
    await api.unwatch(tokenAddress);
    load();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Your watchlist</CardTitle>
        <CardDescription>
          Saved under your wallet address. Prices are refreshed by the background worker.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {error && (
          <p role="alert" className="m-0 text-[13px] text-bad">
            {error}
          </p>
        )}
        {items?.length === 0 && (
          <p className="m-0 text-sm text-muted-foreground">
            Nothing yet. Look up a token and add it.
          </p>
        )}
        {items && items.length > 0 && (
          <ul className="m-0 grid list-none gap-2 p-0">
            {items.map((item) => (
              <li
                key={item.tokenAddress}
                className="flex items-center justify-between gap-3 rounded-md bg-surface px-3 py-2.5"
              >
                <div className="min-w-0">
                  <strong className="text-[15px] font-semibold">{item.symbol}</strong>{" "}
                  <span className="text-sm text-muted-foreground">{item.name}</span>
                  <div className="text-[13px] text-faint">
                    {item.priceUpdatedAt
                      ? `Updated ${new Date(item.priceUpdatedAt).toLocaleTimeString()}`
                      : "Waiting for first price…"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-semibold">{formatPrice(item.priceUsd)}</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => remove(item.tokenAddress)}
                    aria-label={`Remove ${item.symbol}`}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
