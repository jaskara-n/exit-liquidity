"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { ChevronLeft, Wallet } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { shortAddress } from "@/lib/format";

import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { isWalletAddress } from "./wallet-home";

/**
 * The wallet a Wallet-tab page is about: the one on the Wallet tab (?address=),
 * else the connected one. Reading needs no connection.
 */
export function useViewedWallet(): string | null {
  const fromUrl = useSearchParams().get("address");
  const { publicKey } = useWallet();
  return fromUrl && isWalletAddress(fromUrl) ? fromUrl : (publicKey?.toBase58() ?? null);
}

export const walletHref = (path: string, address: string | null) =>
  address ? `${path}?address=${encodeURIComponent(address)}` : path;

/** Header for pages inside the Wallet tab: back to the wallet, title, which wallet. */
export function WalletSubpageHeader({
  title,
  description,
  address,
}: {
  title: string;
  description: string;
  address: string | null;
}) {
  return (
    <header className="grid gap-3">
      <Link
        href={walletHref("/", address)}
        className="inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" aria-hidden />
        Wallet
      </Link>
      <div className="grid gap-1">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="m-0 text-2xl font-semibold tracking-tight">{title}</h1>
          {address && (
            <span className="font-mono text-[12px] text-muted-foreground" title={address}>
              {shortAddress(address)}
            </span>
          )}
        </div>
        <p className="m-0 text-[13px] text-muted-foreground">{description}</p>
      </div>
    </header>
  );
}

/** Shown when there is no wallet to read: paste one on the Wallet tab, or connect. */
export function PickWallet({ children }: { children: ReactNode }) {
  const { setVisible } = useWalletModal();
  return (
    <Card className="grid gap-3 p-5">
      <p className="m-0 text-[13px] text-muted-foreground">{children}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button size="lg" asChild>
          <Link href="/">Paste a wallet</Link>
        </Button>
        <Button size="lg" variant="secondary" onClick={() => setVisible(true)}>
          <Wallet aria-hidden />
          Connect wallet
        </Button>
      </div>
    </Card>
  );
}
