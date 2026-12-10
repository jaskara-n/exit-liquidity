"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { PwaSetup } from "./pwa";

// The wallet button reads browser-only wallet state, so render it on the client only.
const WalletMultiButton = dynamic(
  () => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton),
  { ssr: false },
);

export const NAV = [
  { href: "/", label: "Value", icon: "◎" },
  { href: "/exit", label: "Exit", icon: "⇲" },
  { href: "/report", label: "Report", icon: "▤" },
  { href: "/check", label: "Before buying", icon: "✓" },
  { href: "/explore", label: "Explore", icon: "⌕" },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <div className="shell">
      <header className="topbar">
        <Link href="/" className="brand" aria-label="Exit Liquidity home">
          <span className="brand-mark" aria-hidden>
            ⇲
          </span>
          <span>Exit Liquidity</span>
        </Link>
        <nav className="topnav" aria-label="Main">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className={isActive(item.href) ? "active" : ""}>
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="topbar-actions">
          <Link href="/alerts" className="icon-button" aria-label="Alerts">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 2 6.5H4c.5-1 2-2.5 2-6.5Zm4 9.5a2 2 0 0 0 4 0"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Link>
          <Link href="/account" className="icon-button" aria-label="Account">
            ⚙
          </Link>
          <WalletMultiButton />
        </div>
      </header>

      <PwaSetup />
      <main className="content">{children}</main>

      <nav
        className="tabbar"
        aria-label="Main"
        style={{ gridTemplateColumns: `repeat(${NAV.length}, 1fr)` }}
      >
        {NAV.map((item) => (
          <Link key={item.href} href={item.href} className={isActive(item.href) ? "active" : ""}>
            <span className="tab-icon" aria-hidden>
              {item.icon}
            </span>
            <span className="tab-label">{item.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
