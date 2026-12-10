"use client";

import { ExploreScreen } from "@/components/explore";

export default function ExplorePage() {
  return (
    <>
      <div className="page-head">
        <h1>Explore</h1>
        <p className="muted">Look at any wallet or token, using real CoinGecko pool data.</p>
      </div>
      <ExploreScreen />
    </>
  );
}
