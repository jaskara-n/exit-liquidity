import type { ReactNode } from "react";

/** Required on every screen that shows CoinGecko numbers. */
export function Attribution() {
  return (
    <p className="attribution">
      <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
        Data by CoinGecko API
      </a>
    </p>
  );
}

export function TokenIcon({
  src,
  symbol,
  size = 36,
}: {
  src: string | null;
  symbol: string;
  size?: number;
}) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img className="token-icon" src={src} alt="" width={size} height={size} loading="lazy" />
    );
  }
  return (
    <span
      className="token-icon token-icon--fallback"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {symbol.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>;
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton-line" />
      ))}
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-note" role="alert">
      <span>{message}</span>
      {onRetry && (
        <button className="link" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: "good" | "bad" | "muted";
}) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${tone ? `tone-${tone}` : ""}`}>{value}</div>
    </div>
  );
}
