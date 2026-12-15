"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { ConnectPrompt } from "@/components/connect-prompt";
import { ExitScreen } from "@/components/exit-options";
import { Attribution } from "@/components/ui";

export default function TokenExitPage() {
  return (
    <Suspense>
      <TokenExit />
    </Suspense>
  );
}

function TokenExit() {
  const { mint } = useParams<{ mint: string }>();
  const option = useSearchParams().get("option");
  const { publicKey } = useWallet();
  const wallet = publicKey?.toBase58();

  return (
    <>
      <Link href="/exit" className="back">
        ‹ All tokens
      </Link>
      {wallet ? (
        <ExitScreen wallet={wallet} mint={mint} initialOptionId={option} />
      ) : (
        <>
          <ConnectPrompt title="Connect to see exit options">
            Exit options use your balance of this token.
          </ConnectPrompt>
          <Attribution />
        </>
      )}
    </>
  );
}
