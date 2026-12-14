/**
 * Browser-visible configuration. Only NEXT_PUBLIC_* values belong here: they are
 * inlined into the JavaScript bundle. Server secrets (CoinGecko key, session
 * secret) live in the API and worker only.
 *
 * No cluster is chosen in code: the app's network and RPC, and the exit-guard
 * program's network, RPC and address, all come from env. Moving to mainnet means
 * changing env values only.
 */
import { isSolanaNetwork, type SolanaNetwork } from "./network";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/** The app's cluster: wallets, values and manual sales. */
export const SOLANA_NETWORK: SolanaNetwork | null = parseNetwork(
  process.env.NEXT_PUBLIC_SOLANA_NETWORK,
);
/** Public RPC for the wallet adapter; never a keyed URL. */
export const SOLANA_RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "";

/** The exit-guard program's cluster (auto mode). Defaults to the app's. */
export const EXIT_GUARD_NETWORK: SolanaNetwork | null =
  parseNetwork(process.env.NEXT_PUBLIC_EXIT_GUARD_NETWORK) ?? SOLANA_NETWORK;
export const EXIT_GUARD_RPC_URL = process.env.NEXT_PUBLIC_EXIT_GUARD_RPC_URL || SOLANA_RPC_URL;
/** Empty when auto mode isn't deployed anywhere. */
export const EXIT_GUARD_PROGRAM_ID = process.env.NEXT_PUBLIC_EXIT_GUARD_PROGRAM_ID ?? "";

function parseNetwork(value: string | undefined): SolanaNetwork | null {
  return isSolanaNetwork(value) ? value : null;
}
