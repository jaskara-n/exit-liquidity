"use client";

import { Suspense } from "react";

import { CoinGeckoAttribution } from "@/components/attribution";
import { CleanupView } from "@/components/cleanup";
import { PickWallet, useViewedWallet, WalletSubpageHeader } from "@/components/wallet-subpage";

function Cleanup() {
  const address = useViewedWallet();
  return (
    <div className="grid gap-4">
      <WalletSubpageHeader
        title="Clean up"
        description="Close empty and dead token accounts and get their SOL rent back."
        address={address}
      />
      {address ? (
        <CleanupView address={address} />
      ) : (
        <>
          <PickWallet>
            Pick a wallet to list token accounts that hold only rent, dead tokens, or tiny balances.
            Closing them needs that wallet connected.
          </PickWallet>
          <CoinGeckoAttribution />
        </>
      )}
    </div>
  );
}

export default function CleanupPage() {
  return (
    <Suspense>
      <Cleanup />
    </Suspense>
  );
}
