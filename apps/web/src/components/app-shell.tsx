"use client";

import { LayoutGroup, motion } from "framer-motion";
import { Bell, Compass, Settings, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { BrandMark } from "./brand-mark";
import { PwaSetup } from "./pwa";
import { WalletButton } from "./wallet-button";

/**
 * Three tabs. Every other screen lives under one of them, so each route stays reachable:
 *   Wallet  - home (paste or connect a wallet), token exits, sell, auto exit plans,
 *             report card and clean-up;
 *   Alerts  - push alerts while holding;
 *   Explore - any wallet, worst exits, backtests, and "before buying" checks.
 * Settings (account) is the gear in the top bar.
 */
export const NAV: readonly { href: string; label: string; icon: LucideIcon; routes: string[] }[] = [
  {
    href: "/",
    label: "Wallet",
    icon: Wallet,
    routes: ["/", "/exit", "/report", "/cleanup", "/plans"],
  },
  { href: "/alerts", label: "Alerts", icon: Bell, routes: ["/alerts"] },
  { href: "/explore", label: "Explore", icon: Compass, routes: ["/explore", "/check"] },
];

export function activeTab(pathname: string): string | null {
  for (const item of NAV) {
    if (item.routes.some((r) => (r === "/" ? pathname === "/" : pathname.startsWith(r)))) {
      return item.href;
    }
  }
  return null;
}

const spring = { type: "spring", stiffness: 520, damping: 38, mass: 0.8 } as const;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const active = activeTab(pathname);

  return (
    <div className="shell">
      <header className="topbar" data-slot="topbar">
        <Link
          href="/"
          className="flex items-center gap-2.5 font-bold tracking-tight whitespace-nowrap"
          aria-label="Exit Liquidity home"
        >
          <BrandMark className="size-7" />
          <span className="hidden min-[380px]:inline">Exit Liquidity</span>
        </Link>

        <LayoutGroup id="topnav">
          <nav className="topnav" aria-label="Main">
            {NAV.map((item) => (
              <TabLink key={item.href} item={item} active={active === item.href} variant="top" />
            ))}
          </nav>
        </LayoutGroup>

        <div className="ml-auto flex items-center gap-2">
          <Link
            href="/account"
            aria-label="Settings"
            aria-current={pathname.startsWith("/account") ? "page" : undefined}
            className={cn(
              "grid size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground",
              pathname.startsWith("/account") && "bg-surface-2 text-foreground",
            )}
          >
            <Settings className="size-[18px]" aria-hidden />
          </Link>
          <WalletButton />
        </div>
      </header>

      <PwaSetup />
      <motion.main
        key={active ?? pathname}
        className="content"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={spring}
      >
        {children}
      </motion.main>

      <LayoutGroup id="tabbar">
        <nav className="tabbar" aria-label="Main tabs" data-slot="tabbar">
          {NAV.map((item) => (
            <TabLink key={item.href} item={item} active={active === item.href} variant="bottom" />
          ))}
        </nav>
      </LayoutGroup>
    </div>
  );
}

function TabLink({
  item,
  active,
  variant,
}: {
  item: (typeof NAV)[number];
  active: boolean;
  variant: "top" | "bottom";
}) {
  const Icon = item.icon;
  if (variant === "top") {
    return (
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative rounded-full px-3.5 py-2 text-[14px] font-medium transition-colors",
          active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {active && (
          <motion.span
            layoutId="topnav-pill"
            className="absolute inset-0 -z-10 rounded-full bg-surface-2"
            transition={spring}
          />
        )}
        {item.label}
      </Link>
    );
  }
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex flex-col items-center justify-center gap-1 py-2 text-[11px] font-semibold transition-colors",
        active ? "text-foreground" : "text-faint hover:text-muted-foreground",
      )}
    >
      {active && (
        <motion.span
          layoutId="tab-indicator"
          className="absolute top-0 h-0.5 w-8 rounded-full bg-primary"
          transition={spring}
        />
      )}
      <motion.span animate={{ scale: active ? 1 : 0.94 }} transition={spring} className="grid">
        <Icon
          className={cn("size-[22px]", active && "text-primary")}
          strokeWidth={active ? 2.2 : 1.8}
          aria-hidden
        />
      </motion.span>
      {item.label}
    </Link>
  );
}
