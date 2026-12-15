"use client";

import { useParams } from "next/navigation";

import { WalletExplore } from "@/components/explore";
import { BackLink, ErrorNote } from "@/components/real-value";
import { isBase58Address } from "@/lib/share-card";

export default function ExploreWalletPage() {
  const { address } = useParams<{ address: string }>();
  return (
    <>
      <BackLink href="/explore">Explore</BackLink>
      {isBase58Address(address) ? (
        <WalletExplore address={address} />
      ) : (
        <ErrorNote message="That doesn't look like a Solana address." />
      )}
    </>
  );
}
