"use client";

import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import type { ReactNode } from "react";

import { SOLANA_RPC_URL } from "@/lib/config";

import "@solana/wallet-adapter-react-ui/styles.css";

/**
 * An empty wallet list means "use every wallet that implements the Wallet Standard"
 * (Phantom, Solflare, Backpack and others), discovered at runtime.
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConnectionProvider endpoint={SOLANA_RPC_URL}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
