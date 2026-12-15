"use client";

import { Suspense } from "react";

import { CoinGeckoAttribution } from "@/components/attribution";
import { ReportCardView } from "@/components/report-card";
import { PickWallet, useViewedWallet, WalletSubpageHeader } from "@/components/wallet-subpage";

function Report() {
  const address = useViewedWallet();
  return (
    <div className="grid gap-4">
      <WalletSubpageHeader
        title="Report card"
        description="What past sales cost in slippage, and how this wallet tends to sell."
        address={address}
      />
      {address ? (
        <ReportCardView key={address} address={address} />
      ) : (
        <>
          <PickWallet>
            Pick a wallet to compare each past sale with the CoinGecko market value at that time.
          </PickWallet>
          <CoinGeckoAttribution />
        </>
      )}
    </div>
  );
}

export default function ReportPage() {
  return (
    <Suspense>
      <Report />
    </Suspense>
  );
}
