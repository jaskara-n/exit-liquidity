/**
 * Cluster names and Solana Explorer links. Mirrors packages/solana/src/network.ts
 * (the web app doesn't bundle the server packages).
 */
export const SOLANA_NETWORKS = ["mainnet-beta", "devnet", "testnet", "localnet"] as const;
export type SolanaNetwork = (typeof SOLANA_NETWORKS)[number];

export function isSolanaNetwork(value: unknown): value is SolanaNetwork {
  return typeof value === "string" && (SOLANA_NETWORKS as readonly string[]).includes(value);
}

export function networkLabel(network: SolanaNetwork | null): string {
  if (!network) return "an unknown cluster";
  return network === "mainnet-beta" ? "mainnet" : network;
}

export function explorerUrl(
  kind: "tx" | "address",
  value: string,
  network: SolanaNetwork | null,
  rpcUrl?: string,
): string {
  const base = `https://explorer.solana.com/${kind}/${value}`;
  if (!network || network === "mainnet-beta") return base;
  if (network === "localnet") {
    return `${base}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl ?? "http://127.0.0.1:8899")}`;
  }
  return `${base}?cluster=${network}`;
}
