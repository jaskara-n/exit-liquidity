/**
 * Browser-visible configuration. Only NEXT_PUBLIC_* values belong here: they are
 * inlined into the JavaScript bundle. Server secrets (CoinGecko key, session
 * secret) live in the API and worker only.
 */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
export const SOLANA_RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
