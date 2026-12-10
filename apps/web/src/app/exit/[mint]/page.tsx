"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useParams } from "next/navigation";

import { ConnectPrompt } from "@/components/connect-prompt";
import { ExitScreen } from "@/components/exit-options";
import { Attribution } from "@/components/ui";

export default function TokenExitPage() {
  const { mint } = useParams<{ mint: string }>();
  const { publicKey } = useWallet();
  const wallet = publicKey?.toBase58();

  return (
    <>
      <Link href="/exit" className="back">
        ‹ All tokens
      </Link>
      {wallet ? (
        <ExitScreen wallet={wallet} mint={mint} />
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
