"use client";

import { shortAddress } from "@/lib/format";

import { Skeleton } from "./ui";
import type { useWalletSession } from "./use-wallet-session";

/** Offered wherever a /me route needs a session. Same wallet-message sign-in as the account page. */
export function SignInGate({
  session,
  what,
}: {
  session: ReturnType<typeof useWalletSession>;
  what: string;
}) {
  const { state, address, signIn, error } = session;
  if (state.status === "checking") return <Skeleton lines={2} />;
  return (
    <div className="stack">
      <p className="muted small">
        {what} is tied to your account. Signing a message proves you own{" "}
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
