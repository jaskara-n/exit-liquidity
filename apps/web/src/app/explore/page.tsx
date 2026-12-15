"use client";

import { ShieldCheck } from "lucide-react";

import { ExploreScreen } from "@/components/explore";
import { NavRow } from "@/components/nav-row";

export default function ExplorePage() {
  return (
    <>
      <div className="page-head">
        <h1>Explore</h1>
        <p className="muted">Look at any wallet or token, using real CoinGecko pool data.</p>
      </div>
      <NavRow
        href="/check"
        icon={ShieldCheck}
        title="Before buying"
        description="Find the real token, the round-trip cost and a safe buy size."
      />
      <ExploreScreen />
    </>
  );
}
