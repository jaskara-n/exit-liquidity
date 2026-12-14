/**
 * Which Solana cluster a service talks to. Nothing in the code picks one: the API,
 * worker and web app read it from env (SOLANA_NETWORK for the app, EXIT_GUARD_NETWORK
 * for the exit-guard program), so moving to mainnet means changing env values only.
 */
export const SOLANA_NETWORKS = ["mainnet-beta", "devnet", "testnet", "localnet"] as const;
export type SolanaNetwork = (typeof SOLANA_NETWORKS)[number];

export function isSolanaNetwork(value: unknown): value is SolanaNetwork {
  return typeof value === "string" && (SOLANA_NETWORKS as readonly string[]).includes(value);
}

/** Human label, e.g. for "Guard live on devnet". */
export function networkLabel(network: SolanaNetwork): string {
  return network === "mainnet-beta" ? "mainnet" : network;
}

/**
 * Solana Explorer link for a transaction or address on `network`. A localnet link
 * needs the RPC URL, which the explorer opens as a custom cluster.
 */
export function explorerUrl(
  kind: "tx" | "address",
  value: string,
  network: SolanaNetwork,
  rpcUrl?: string,
): string {
  const base = `https://explorer.solana.com/${kind}/${value}`;
  if (network === "mainnet-beta") return base;
  if (network === "localnet") {
    return `${base}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl ?? "http://127.0.0.1:8899")}`;
  }
  return `${base}?cluster=${network}`;
}
