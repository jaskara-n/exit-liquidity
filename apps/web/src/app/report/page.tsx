"use client";

import { useWallet } from "@solana/wallet-adapter-react";

import { ConnectPrompt } from "@/components/connect-prompt";
import { ReportCardView } from "@/components/report-card";
import { Attribution } from "@/components/ui";

export default function ReportPage() {
  const { publicKey } = useWallet();
  const address = publicKey?.toBase58();

  return (
    <>
      <div className="page-head">
        <h1>Report card</h1>
        <p className="muted">What your past sales cost in slippage, and how you tend to sell.</p>
      </div>
      {address ? (
        <ReportCardView address={address} />
      ) : (
        <>
          <ConnectPrompt title="See what your sales cost">
            Connect a Solana wallet to compare each past sale with the CoinGecko market value at
            that time.
          </ConnectPrompt>
          <Attribution />
        </>
      )}
    </>
  );
}
