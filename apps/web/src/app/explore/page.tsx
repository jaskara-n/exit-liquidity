"use client";

import { ShieldCheck } from "lucide-react";

import { ExploreScreen } from "@/components/explore";
import { NavRow } from "@/components/nav-row";
import { PageHead } from "@/components/real-value";

export default function ExplorePage() {
  return (
    <>
      <PageHead title="Explore">
        <p className="m-0 text-sm text-muted-foreground">
          Look at any wallet or token, using real CoinGecko pool data.
        </p>
      </PageHead>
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
