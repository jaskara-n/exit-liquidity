/**
 * Where the exit-guard program lives, from env only. Auto-mode plans are created,
 * checked and cancelled on this cluster, which can differ from the app's (today the
 * app reads mainnet and the guard runs on devnet).
 */
import { PublicKey } from "@solana/web3.js";

import type { Env } from "../env.ts";
import {
  getAccount,
  isSolanaAddress,
  networkLabel,
  USDC_MINT,
  type SolanaNetwork,
} from "./solana.ts";

export interface GuardConfig {
  network: SolanaNetwork | null;
  rpcUrl: string;
  /** Null turns auto mode off. */
  programId: PublicKey | null;
  /** The token parts are sold into on the guard's cluster. */
  outputMint: string;
}

export function guardConfig(env: Env): GuardConfig {
  return {
    network: env.EXIT_GUARD_NETWORK ?? env.SOLANA_NETWORK ?? null,
    rpcUrl: env.EXIT_GUARD_RPC_URL ?? env.SOLANA_RPC_URL,
    programId:
      env.EXIT_GUARD_PROGRAM_ID && isSolanaAddress(env.EXIT_GUARD_PROGRAM_ID)
        ? new PublicKey(env.EXIT_GUARD_PROGRAM_ID)
        : null,
    outputMint: env.EXIT_GUARD_OUTPUT_MINT || USDC_MINT,
  };
}

/** Returns why plans can't be created on the guard's cluster, or null when the program is there. */
export type GuardCheck = () => Promise<string | null>;

/**
 * Checks that the program account exists and is executable on the guard's cluster, so a
 * plan can never be created where no program would enforce it (for example, mainnet before
 * the mainnet deploy). The answer is cached for five minutes; RPC errors are not cached.
 */
export function createGuardCheck(guard: GuardConfig, ttlMs = 5 * 60_000): GuardCheck {
  let cached: { at: number; problem: string | null } | null = null;
  return async () => {
    if (cached && Date.now() - cached.at < ttlMs) return cached.problem;
    const where = guard.network ? networkLabel(guard.network) : "this cluster";
    if (!guard.programId) return `No exit-guard program is configured for ${where}.`;
    const account = await getAccount(guard.rpcUrl, guard.programId.toBase58()).catch(
      () => undefined,
    );
    if (account === undefined) return `Could not reach ${where} to check the exit-guard program.`;
    const problem =
      account && account.owner.startsWith("BPFLoader")
        ? null
        : `The exit-guard program is not deployed on ${where}, so no plan can be enforced there yet.`;
    cached = { at: Date.now(), problem };
    return problem;
  };
}
