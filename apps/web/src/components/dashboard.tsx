"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { api, type Token, type WatchlistItem } from "@/lib/api";
import { formatPrice, formatUsdCompact, shortAddress } from "@/lib/format";

import { InstallApp } from "./pwa";
import { Attribution } from "./ui";
import { useWalletSession } from "./use-wallet-session";

export function Dashboard() {
  const session = useWalletSession();
  const signedIn = session.state.status === "signed-in";

  return (
    <>
      <div className="page-head">
        <h1>Account</h1>
      </div>
      <AccountCard session={session} />
      {signedIn && (
        <Link href="/alerts" className="card card-link">
          <div>
            <h2>Alerts</h2>
            <p className="muted small">Push notifications, stop-losses and the daily digest.</p>
          </div>
          <span className="chevron" aria-hidden>
            ›
          </span>
        </Link>
      )}
      <InstallApp />
      {signedIn && (
        <Link href="/plans" className="card card-link">
          <div>
            <h2>Auto mode plans</h2>
            <p className="muted small">Your plans, their parts, and permission controls.</p>
          </div>
          <span className="chevron" aria-hidden>
            ›
          </span>
        </Link>
      )}
      {signedIn && (
        <Link href="/cleanup" className="card card-link">
          <div>
            <h2>Clean up</h2>
            <p className="muted small">Close empty and dead token accounts to get SOL back.</p>
          </div>
          <span className="chevron" aria-hidden>
            ›
          </span>
        </Link>
      )}
      <TokenLookup signedIn={signedIn} />
      {signedIn && <Watchlist key={session.address} />}
      <Attribution />
    </>
  );
}

function AccountCard({ session }: { session: ReturnType<typeof useWalletSession> }) {
  const { state, error, signIn, signOut, address } = session;

  return (
    <section className="card">
      <h2>Account</h2>
      {state.status === "disconnected" && (
        <p className="muted">
          Connect a Solana wallet. Your wallet is your account: no sign-up, no email.
        </p>
      )}
      {state.status === "checking" && <p className="muted">Checking session…</p>}
      {(state.status === "needs-sign-in" || state.status === "signing-in") && address && (
        <>
          <p className="muted">
            Sign a message to prove you own <code>{shortAddress(address)}</code>. It is free and
            sends no transaction.
          </p>
          <button className="button" onClick={signIn} disabled={state.status === "signing-in"}>
            {state.status === "signing-in" ? "Waiting for wallet…" : "Sign in with wallet"}
          </button>
        </>
      )}
      {state.status === "signed-in" && (
        <div className="row">
          <div>
            <div className="label">Signed in as</div>
            <code>{state.me.address}</code>
            {state.me.solBalance !== null && (
              <div className="muted">{state.me.solBalance.toFixed(4)} SOL</div>
            )}
          </div>
          <button className="button secondary" onClick={signOut}>
            Sign out
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function TokenLookup({ signedIn }: { signedIn: boolean }) {
  const [query, setQuery] = useState("");
  const [token, setToken] = useState<Token | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    <section className="card">
      <h2>Look up a Solana token</h2>
      <form className="row" onSubmit={lookUp}>
        <input
          className="input"
          placeholder="Token mint address"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
          autoComplete="off"
        />
        <button className="button" disabled={busy || query.trim().length < 32}>
          {busy ? "Loading…" : "Look up"}
        </button>
      </form>

      {token && (
        <div className="token">
          <div className="token-head">
            {token.imageUrl && <img src={token.imageUrl} alt="" width={32} height={32} />}
            <strong>{token.name}</strong>
            <span className="muted">{token.symbol}</span>
          </div>
          <dl className="stats">
            <div>
              <dt>Price</dt>
              <dd>{formatPrice(token.priceUsd)}</dd>
            </div>
            <div>
              <dt>Pool liquidity</dt>
              <dd>{formatUsdCompact(token.liquidityUsd)}</dd>
            </div>
            <div>
              <dt>24h volume</dt>
              <dd>{formatUsdCompact(token.volume24hUsd)}</dd>
            </div>
          </dl>
          {signedIn && (
            <button className="button secondary" onClick={watch}>
              Add to watchlist
            </button>
          )}
        </div>
      )}
      {message && <p className="muted">{message}</p>}
    </section>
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
    <section className="card">
      <h2>Your watchlist</h2>
      <p className="muted">
        Saved under your wallet address. Prices are refreshed by the background worker.
      </p>
      {error && <p className="error">{error}</p>}
      {items?.length === 0 && <p className="muted">Nothing yet. Look up a token and add it.</p>}
      {items && items.length > 0 && (
        <ul className="list">
          {items.map((item) => (
            <li key={item.tokenAddress}>
              <div>
                <strong>{item.symbol}</strong> <span className="muted">{item.name}</span>
                <div className="muted small">
                  {item.priceUpdatedAt
                    ? `Updated ${new Date(item.priceUpdatedAt).toLocaleTimeString()}`
                    : "Waiting for first price…"}
                </div>
              </div>
              <div className="row">
                <span>{formatPrice(item.priceUsd)}</span>
                <button
                  className="link"
                  onClick={() => remove(item.tokenAddress)}
                  aria-label={`Remove ${item.symbol}`}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
