"use client";

import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { clusterApiUrl } from "@solana/web3.js";
import { MotionConfig } from "framer-motion";
import type { ReactNode } from "react";

import { SOLANA_NETWORK, SOLANA_RPC_URL } from "@/lib/config";

import "@solana/wallet-adapter-react-ui/styles.css";

/** The browser RPC: NEXT_PUBLIC_SOLANA_RPC_URL, else the public endpoint of NEXT_PUBLIC_SOLANA_NETWORK. */
const ENDPOINT =
  SOLANA_RPC_URL ||
  (SOLANA_NETWORK && SOLANA_NETWORK !== "localnet" ? clusterApiUrl(SOLANA_NETWORK) : null);

/**
 * An empty wallet list means "use every wallet that implements the Wallet Standard"
 * (Phantom, Solflare, Backpack and others), discovered at runtime.
 */
export function Providers({ children }: { children: ReactNode }) {
  const inner = (
    <WalletProvider wallets={[]} autoConnect>
      <WalletModalProvider>
        {/* Animations follow the OS "reduce motion" setting. */}
        <MotionConfig reducedMotion="user">
          {!ENDPOINT && (
            <p role="alert" className="m-0 bg-bad/15 px-4 py-2 text-center text-[13px] text-bad">
              Set NEXT_PUBLIC_SOLANA_NETWORK (and NEXT_PUBLIC_SOLANA_RPC_URL) to connect a wallet.
            </p>
          )}
          {children}
        </MotionConfig>
      </WalletModalProvider>
    </WalletProvider>
  );
  return ENDPOINT ? <ConnectionProvider endpoint={ENDPOINT}>{inner}</ConnectionProvider> : inner;
}
