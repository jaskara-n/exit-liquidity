"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, LogOut, Wallet } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * Our wallet button, replacing the adapter's purple default. Connecting is only asked for
 * where it is needed (selling, alerts, auto exit); the button is always there to manage it.
 * Fixed width per state so the top bar never shifts.
 */
export function WalletButton({ className }: { className?: string }) {
  const { publicKey, wallet, connecting, disconnect } = useWallet();
  const { setVisible } = useWalletModal();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const address = publicKey?.toBase58();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape"
          : !menuRef.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const base =
    "inline-flex h-9 w-[8.75rem] cursor-pointer items-center justify-center gap-2 rounded-full border border-border-strong bg-surface px-3 text-[13px] font-semibold text-foreground transition-colors hover:bg-surface-2";

  if (!address) {
    return (
      <button
        type="button"
        data-slot="wallet-button"
        className={cn(base, className)}
        onClick={() => setVisible(true)}
        disabled={connecting}
      >
        <Wallet className="size-4 text-primary" aria-hidden />
        {connecting ? "Connecting…" : "Connect"}
      </button>
    );
  }

  return (
    <div ref={menuRef} className={cn("relative", className)} data-slot="wallet-menu">
      <button
        type="button"
        className={base}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Wallet ${address.slice(0, 4)}…${address.slice(-4)}, open menu`}
        onClick={() => setOpen((o) => !o)}
      >
        {wallet?.adapter.icon ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={wallet.adapter.icon} alt="" width={16} height={16} className="size-4" />
        ) : (
          <Wallet className="size-4" aria-hidden />
        )}
        <span className="font-mono text-[12px]">
          {address.slice(0, 4)}…{address.slice(-4)}
        </span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 500, damping: 34 }}
            className="absolute right-0 z-40 mt-2 w-52 origin-top-right rounded-lg border border-border-strong bg-popover p-1 shadow-[0_16px_40px_rgb(0_0_0/0.45)]"
          >
            <MenuItem
              onSelect={async () => {
                await navigator.clipboard.writeText(address);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
            >
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? "Copied" : "Copy address"}
            </MenuItem>
            <MenuItem
              onSelect={() => {
                setOpen(false);
                setVisible(true);
              }}
            >
              <Wallet aria-hidden />
              Change wallet
            </MenuItem>
            <MenuItem
              onSelect={() => {
                setOpen(false);
                void disconnect();
              }}
            >
              <LogOut aria-hidden />
              Disconnect
            </MenuItem>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MenuItem({ children, onSelect }: { children: React.ReactNode; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onSelect}
      className="flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] text-foreground hover:bg-surface-3 [&_svg]:size-4 [&_svg]:text-muted-foreground"
    >
      {children}
    </button>
  );
}
