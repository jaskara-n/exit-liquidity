import { cn } from "@/lib/utils";

/** Required wherever CoinGecko data is shown. */
export function CoinGeckoAttribution({ className }: { className?: string }) {
  return (
    <p className={cn("m-0 text-center text-[12px] text-faint", className)}>
      <a
        href="https://www.coingecko.com/en/api"
        target="_blank"
        rel="noreferrer"
        className="underline-offset-4 hover:text-muted-foreground hover:underline"
      >
        Data by CoinGecko API
      </a>
    </p>
  );
}
