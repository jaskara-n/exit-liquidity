"use client";

import { useWallet } from "@solana/wallet-adapter-react";

import { ConnectPrompt } from "@/components/connect-prompt";
import { RealValueView } from "@/components/real-value";
import { Attribution } from "@/components/ui";

export default function ExitPage() {
  const { publicKey } = useWallet();
  const address = publicKey?.toBase58();

  return (
    <>
      <div className="page-head">
        <h1>Exit options</h1>
        <p className="muted">Pick a token to compare ways out with dumping it now.</p>
      </div>
      {address ? (
        <RealValueView address={address} linkToExit />
      ) : (
        <>
          <ConnectPrompt title="Connect to see your exits">
            See several ways to sell each token, with dollar amounts from CoinGecko pool data.
          </ConnectPrompt>
          <Attribution />
        </>
      )}
    </>
  );
}
