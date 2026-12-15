"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { ChevronLeft, Wallet } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { CoinGeckoAttribution } from "@/components/attribution";
import { ExitScreen } from "@/components/exit-options";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { isWalletAddress } from "@/components/wallet-home";

export default function TokenExitPage() {
  return (
    <Suspense>
      <TokenExit />
    </Suspense>
  );
}

/**
 * Sell confirm for one token. The wallet comes from the link (?wallet=, set by the
 * token sheet) or the connected wallet; options and quotes need no connection.
 * Connecting is asked for only when approving the sale.
 */
function TokenExit() {
  const { mint } = useParams<{ mint: string }>();
  const params = useSearchParams();
  const option = params.get("option");
  const fromUrl = params.get("wallet");
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const wallet = fromUrl && isWalletAddress(fromUrl) ? fromUrl : (publicKey?.toBase58() ?? null);

  return (
    <div className="grid gap-4">
      <Link
        href={wallet ? `/?address=${encodeURIComponent(wallet)}` : "/"}
        className="inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" aria-hidden />
        Wallet
      </Link>
      {wallet ? (
        <ExitScreen key={wallet} wallet={wallet} mint={mint} initialOptionId={option} />
      ) : (
        <Card className="grid gap-3 p-5">
          <h1 className="m-0 text-lg font-semibold">Which wallet is selling?</h1>
          <p className="m-0 text-[13px] text-muted-foreground">
            Exit options use a wallet&apos;s balance of this token. Paste any wallet on the Wallet
            tab, or connect the one that holds it — you&apos;ll approve any sale in that wallet.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button size="lg" onClick={() => setVisible(true)}>
              <Wallet aria-hidden />
              Connect wallet
            </Button>
            <Button size="lg" variant="secondary" asChild>
              <Link href="/">Paste a wallet</Link>
            </Button>
          </div>
          <CoinGeckoAttribution />
        </Card>
      )}
    </div>
  );
}
