"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { GuardBadge, PlansScreen } from "@/components/auto-mode";
import { ConnectPrompt } from "@/components/connect-prompt";
import { Attribution } from "@/components/ui";

export default function PlansPage() {
  const { publicKey } = useWallet();
  const wallet = publicKey?.toBase58();

  return (
    <>
      <Link
        href="/exit"
        className="mb-4 inline-flex items-center text-[13px] text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" aria-hidden />
        Exit
      </Link>
      <div className="mb-5 flex flex-col gap-2">
        <h1 className="m-0 text-2xl font-semibold tracking-tight">Auto exit plans</h1>
        <div>
          <GuardBadge />
        </div>
        <p className="m-0 text-sm text-muted-foreground">
          Each plan sells one token in parts, never below your lowest prices. Cancel any time, or
          remove the permission in one tap.
        </p>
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
