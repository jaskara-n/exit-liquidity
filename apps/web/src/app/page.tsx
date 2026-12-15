"use client";

import { ClipboardList, Recycle, Timer } from "lucide-react";
import { useRouter } from "next/navigation";
import { Suspense } from "react";

import { HoldingInsights } from "@/components/holding-insights";
import { NavRow } from "@/components/nav-row";
import { WalletHome } from "@/components/wallet-home";

function WalletTab() {
  const router = useRouter();
  return (
    <WalletHome
      onSelectToken={(h, wallet) =>
        router.push(`/exit/${h.mint}?wallet=${encodeURIComponent(wallet)}`)
      }
      below={(address) => (
        <>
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
      )}
    />
  );
}

export default function WalletPage() {
  return (
    <Suspense>
      <WalletTab />
    </Suspense>
  );
}
