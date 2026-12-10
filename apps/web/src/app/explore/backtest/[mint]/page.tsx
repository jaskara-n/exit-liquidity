"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { BacktestScreen } from "@/components/explore";
import { ErrorNote } from "@/components/ui";
import { isBase58Address } from "@/lib/share-card";

export default function BacktestPage() {
  const { mint } = useParams<{ mint: string }>();
  return (
    <>
      <Link href="/explore" className="back">
        ‹ Explore
      </Link>
      {isBase58Address(mint) ? (
        <BacktestScreen mint={mint} />
      ) : (
        <ErrorNote message="That doesn't look like a Solana token address." />
      )}
    </>
  );
}
