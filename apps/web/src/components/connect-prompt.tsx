"use client";

import dynamic from "next/dynamic";

const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false },
);

export function ConnectPrompt({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card connect">
      <h1>{title}</h1>
      <p className="muted">{children}</p>
      <div className="connect-actions">
        <WalletMultiButton />
      </div>
      <p className="muted small">
        No sign-up. Your wallet is your account. Connecting reads balances only.
      </p>
    </section>
  );
}
