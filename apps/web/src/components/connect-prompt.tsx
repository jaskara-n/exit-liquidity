"use client";

import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { Wallet } from "lucide-react";

import { Button } from "./ui/button";
import { Card } from "./ui/card";

export function ConnectPrompt({ title, children }: { title: string; children: React.ReactNode }) {
  const { setVisible } = useWalletModal();
  return (
    <Card>
      <div className="grid gap-4 p-5">
        <div className="grid gap-1">
          <h1 className="m-0 text-xl font-semibold tracking-tight">{title}</h1>
          <p className="m-0 text-sm text-muted-foreground">{children}</p>
        </div>
        <Button size="lg" onClick={() => setVisible(true)}>
          <Wallet aria-hidden />
          Connect wallet
        </Button>
        <p className="m-0 text-[13px] text-faint">
          No sign-up. Your wallet is your account. Connecting reads balances only.
        </p>
      </div>
    </Card>
  );
}
