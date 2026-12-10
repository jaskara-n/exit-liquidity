"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { WalletExplore } from "@/components/explore";
import { ErrorNote } from "@/components/ui";
import { isBase58Address } from "@/lib/share-card";

export default function ExploreWalletPage() {
  const { address } = useParams<{ address: string }>();
  return (
    <>
      <Link href="/explore" className="back">
        ‹ Explore
      </Link>
      {isBase58Address(address) ? (
        <WalletExplore address={address} />
      ) : (
        <ErrorNote message="That doesn't look like a Solana address." />
      )}
    </>
  );
}
