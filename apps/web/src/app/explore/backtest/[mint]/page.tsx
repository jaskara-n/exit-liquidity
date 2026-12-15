"use client";

import { useParams } from "next/navigation";

import { BacktestScreen } from "@/components/explore";
import { BackLink, ErrorNote } from "@/components/real-value";
import { isBase58Address } from "@/lib/share-card";

export default function BacktestPage() {
  const { mint } = useParams<{ mint: string }>();
  return (
    <>
      <BackLink href="/explore">Explore</BackLink>
      {isBase58Address(mint) ? (
        <BacktestScreen mint={mint} />
      ) : (
        <ErrorNote message="That doesn't look like a Solana token address." />
      )}
    </>
  );
}
