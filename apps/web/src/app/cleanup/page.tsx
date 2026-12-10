"use client";

import { useWallet } from "@solana/wallet-adapter-react";

import { CleanupView } from "@/components/cleanup";
import { ConnectPrompt } from "@/components/connect-prompt";
import { Attribution } from "@/components/ui";

export default function CleanupPage() {
  const { publicKey } = useWallet();
  const address = publicKey?.toBase58();

  return (
    <>
      <div className="page-head">
        <h1>Clean up</h1>
        <p className="muted">Close empty and dead token accounts and get their SOL rent back.</p>
      </div>
      {address ? (
        <CleanupView address={address} />
      ) : (
        <>
          <ConnectPrompt title="Get your rent back">
            Connect a Solana wallet to list token accounts that hold only rent, dead tokens, or tiny
            balances.
          </ConnectPrompt>
          <Attribution />
        </>
      )}
    </>
  );
}
