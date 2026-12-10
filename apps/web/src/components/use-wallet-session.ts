"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useCallback, useEffect, useState } from "react";

import { api, type Me } from "@/lib/api";

export type SessionState =
  | { status: "disconnected" }
  | { status: "checking" }
  | { status: "needs-sign-in" }
  | { status: "signing-in" }
  | { status: "signed-in"; me: Me };

/**
 * The connected wallet is the account. Signing a one-time message proves the
 * user controls it; the API then sets an httpOnly session cookie.
 */
export function useWalletSession() {
  const { publicKey, signMessage, disconnect } = useWallet();
  const address = publicKey?.toBase58() ?? null;
  const [state, setState] = useState<SessionState>({ status: "disconnected" });
  const [error, setError] = useState<string | null>(null);

  // On connect (or wallet switch), reuse an existing session for this wallet if there is one.
  useEffect(() => {
    if (!address) {
      setState({ status: "disconnected" });
      return;
    }
    let cancelled = false;
    setState({ status: "checking" });
    api
      .me()
      .then((me) => {
        if (cancelled) return;
        setState(
          me.address === address ? { status: "signed-in", me } : { status: "needs-sign-in" },
        );
      })
      .catch(() => !cancelled && setState({ status: "needs-sign-in" }));
    return () => {
      cancelled = true;
    };
  }, [address]);

  const signIn = useCallback(async () => {
    if (!address || !signMessage) {
      setError("This wallet cannot sign messages.");
      return;
    }
    setError(null);
    setState({ status: "signing-in" });
    try {
      const { nonce, message } = await api.requestSignIn(address);
      const signature = await signMessage(new TextEncoder().encode(message));
      await api.verifySignIn(nonce, toBase64(signature));
      setState({ status: "signed-in", me: await api.me() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed");
      setState({ status: "needs-sign-in" });
    }
  }, [address, signMessage]);

  const signOut = useCallback(async () => {
    await api.signOut().catch(() => undefined);
    await disconnect();
  }, [disconnect]);

  return { address, state, error, signIn, signOut };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
