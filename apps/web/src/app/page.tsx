"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { ClipboardList, Recycle, Timer } from "lucide-react";

import { ConnectPrompt } from "@/components/connect-prompt";
import { HoldingInsights } from "@/components/holding-insights";
import { NavRow } from "@/components/nav-row";
import { RealValueView } from "@/components/real-value";
import { Attribution } from "@/components/ui";

export default function RealValuePage() {
  const { publicKey } = useWallet();
  const address = publicKey?.toBase58();

  return (
    <>
      <div className="page-head">
        <h1>Real value</h1>
        <p className="muted">What your wallet shows vs what you would get if you sold now.</p>
      </div>
      {address ? (
        <>
          <RealValueView address={address} linkToExit />
          <HoldingInsights address={address} />
          <div className="grid gap-2">
            <NavRow
              href="/plans"
              icon={Timer}
              title="Auto exit plans"
              description="Sell in parts, never below your lowest price."
            />
            <NavRow
              href="/report"
              icon={ClipboardList}
              title="Report card"
              description="What your past sales cost in slippage."
            />
            <NavRow
              href="/cleanup"
              icon={Recycle}
              title="Clean up"
              description="Close empty and dead token accounts to get SOL back."
            />
          </div>
        </>
      ) : (
        <>
          <ConnectPrompt title="Don't be exit liquidity">
            Connect a Solana wallet to see each token&apos;s shown value next to what selling it
            right now would actually return, from CoinGecko pool data.
          </ConnectPrompt>
          <Attribution />
        </>
      )}
    </>
  );
}
