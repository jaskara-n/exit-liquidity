"use client";

import { ClipboardList, Recycle, Timer } from "lucide-react";
import { Suspense, useState } from "react";

import { HoldingInsights } from "@/components/holding-insights";
import { NavRow } from "@/components/nav-row";
import { TokenSheet } from "@/components/token-sheet";
import { WalletHome } from "@/components/wallet-home";
import { walletHref } from "@/components/wallet-subpage";
import type { ValuedHolding } from "@/lib/api";

function WalletTab() {
  const [picked, setPicked] = useState<{ wallet: string; holding: ValuedHolding } | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <WalletHome
        onSelectToken={(holding, wallet) => {
          setPicked({ wallet, holding });
          setOpen(true);
        }}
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
                href={walletHref("/report", address)}
                icon={ClipboardList}
                title="Report card"
                description="What your past sales cost in slippage."
              />
              <NavRow
                href={walletHref("/cleanup", address)}
                icon={Recycle}
                title="Clean up"
                description="Close empty and dead token accounts to get SOL back."
              />
            </div>
          </>
        )}
      />
      <TokenSheet
        wallet={picked?.wallet ?? ""}
        holding={picked?.holding ?? null}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

export default function WalletPage() {
  return (
    <Suspense>
      <WalletTab />
    </Suspense>
  );
}
