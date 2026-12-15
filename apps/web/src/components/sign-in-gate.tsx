"use client";

import { shortAddress } from "@/lib/format";

import { Button } from "./ui/button";
import { Skeleton } from "./ui/misc";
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
  if (state.status === "checking") {
    return <Skeleton aria-busy="true" aria-label="Loading" className="h-[104px] w-full" />;
  }
  return (
    <div className="grid gap-3">
      <p className="m-0 text-[13px] text-muted-foreground">
        {what} is tied to your account. Signing a message proves you own{" "}
        {address ? (
          <code className="rounded-sm bg-surface-2 px-1.5 py-0.5 font-mono text-[12px]">
            {shortAddress(address)}
          </code>
        ) : (
          "this wallet"
        )}
        . It is free and sends no transaction.
      </p>
      <Button
        variant="secondary"
        className="w-full"
        onClick={signIn}
        disabled={state.status === "signing-in" || !address}
      >
        {state.status === "signing-in" ? "Waiting for wallet…" : "Sign in with wallet"}
      </Button>
      {error && (
        <p role="alert" className="m-0 text-[13px] text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
