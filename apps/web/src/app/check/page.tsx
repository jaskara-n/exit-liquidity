"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { CheckScreen } from "@/components/token-check";

function CheckPageInner() {
  const params = useSearchParams();
  const router = useRouter();
  const mint = params.get("mint");

  return (
    <>
      <div className="page-head">
        <h1>Before buying</h1>
        <p className="muted">
          Find the real token, see what a round trip costs and how much you can buy safely.
        </p>
      </div>
      <CheckScreen
        mint={mint}
        onSelect={(m) => router.push(m ? `/check?mint=${encodeURIComponent(m)}` : "/check")}
      />
    </>
  );
}

export default function CheckPage() {
  return (
    <Suspense>
      <CheckPageInner />
    </Suspense>
  );
}
