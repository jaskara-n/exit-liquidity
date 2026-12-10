"use client";

import { useWallet } from "@solana/wallet-adapter-react";

import { ConnectPrompt } from "@/components/connect-prompt";
import { HoldingInsights } from "@/components/holding-insights";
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
