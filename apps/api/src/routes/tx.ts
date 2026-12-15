import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { AppDeps } from "../app.ts";
import { guardConfig } from "../lib/guard.ts";
import { rpc, SolanaRpcError } from "../lib/solana.ts";

/** "app" is the app's cluster (sales, clean-up); "guard" is the exit-guard program's (auto-mode plans). */
const Target = z.enum(["app", "guard"]).default("app");
const SendBody = z.object({ transaction: z.base64().max(2_000), network: Target });
const StatusParams = z.object({ signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/) });
const StatusQuery = z.object({ network: Target });

/** Turns a preflight failure from the node into something a user can act on. */
export function explainSendError(rpcMessage: string): string {
  const m = rpcMessage.toLowerCase();
  if (m.includes("blockhash not found")) {
    return "This quote expired before it reached Solana. Get a new quote and approve again.";
  }
  if (m.includes("insufficient funds") || m.includes("insufficient lamports")) {
    return "Not enough SOL in the wallet to pay the network fee and account deposit.";
  }
  if (m.includes("slippage") || m.includes("0x1771") || m.includes("6001")) {
    return "The price moved past your max slippage. Get a new quote and try again.";
  }
  return `Solana rejected the transaction: ${rpcMessage}`;
}

/**
 * Relays a transaction the user already signed in their wallet to Solana through
 * the server's RPC (browsers often can't use keyed or rate-limited RPCs), and
 * reports its status. The server never signs anything here.
 */
export const txRoutes: FastifyPluginAsync<AppDeps> = async (app, { env }) => {
  const rpcFor = (network: "app" | "guard") =>
    network === "guard" ? guardConfig(env).rpcUrl : env.SOLANA_RPC_URL;

  app.post("/tx/send", async (request, reply) => {
    const { transaction, network } = SendBody.parse(request.body);
    try {
      const signature = await rpc<string>(rpcFor(network), "sendTransaction", [
        transaction,
        {
          encoding: "base64",
          skipPreflight: false,
          preflightCommitment: "confirmed",
          maxRetries: 0,
        },
      ]);
      return { signature };
    } catch (error) {
      // An answer from the node (preflight failed) is the user's problem to fix, not an outage.
      if (error instanceof SolanaRpcError && error.rpcMessage) {
        return reply
          .code(422)
          .send({ error: "rejected", message: explainSendError(error.rpcMessage) });
      }
      throw error;
    }
  });

  /** Status plus the current block height, so the client knows when an unconfirmed sale has expired. */
  app.get("/tx/:signature", async (request) => {
    const { signature } = StatusParams.parse(request.params);
    const rpcUrl = rpcFor(StatusQuery.parse(request.query).network);
    const [result, blockHeight] = await Promise.all([
      rpc<{ value: ({ confirmationStatus: string | null; err: unknown } | null)[] }>(
        rpcUrl,
        "getSignatureStatuses",
        [[signature], { searchTransactionHistory: false }],
      ),
      rpc<number>(rpcUrl, "getBlockHeight", [{ commitment: "confirmed" }]),
    ]);
    const status = result.value[0];
    if (!status) return { signature, status: "pending" as const, blockHeight };
    if (status.err) {
      return {
        signature,
        status: "failed" as const,
        error: JSON.stringify(status.err),
        blockHeight,
      };
    }
    return { signature, status: status.confirmationStatus ?? "processed", blockHeight };
  });
};
