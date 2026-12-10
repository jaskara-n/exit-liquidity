"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";

import { PlansScreen } from "@/components/auto-mode";
import { ConnectPrompt } from "@/components/connect-prompt";
import { Attribution } from "@/components/ui";

export default function PlansPage() {
  const { publicKey } = useWallet();
  const wallet = publicKey?.toBase58();

  return (
    <>
      <Link href="/exit" className="back">
        ‹ Exit
      </Link>
      <div className="page-head">
        <h1>Auto mode plans</h1>
        <p className="muted">Each plan sells one token in parts, never below your lowest prices.</p>
      </div>
      {wallet ? (
        <PlansScreen key={wallet} wallet={wallet} />
      ) : (
        <ConnectPrompt title="Connect to see your plans">
          Plans belong to the wallet that started them.
        </ConnectPrompt>
      )}
      <Attribution />
    </>
  );
}
