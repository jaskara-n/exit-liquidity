"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { PageHead } from "@/components/real-value";
import { CheckScreen } from "@/components/token-check";

function CheckPageInner() {
  const params = useSearchParams();
  const router = useRouter();
  const mint = params.get("mint");

  return (
    <>
      <PageHead title="Before buying">
        <p className="m-0 text-sm text-muted-foreground">
          Find the real token, see what a round trip costs and how much you can buy safely.
        </p>
      </PageHead>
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
