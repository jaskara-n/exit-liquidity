import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { AppDeps } from "../app.ts";
import { rpc } from "../lib/solana.ts";

const SendBody = z.object({ transaction: z.base64().max(2_000) });
const StatusParams = z.object({ signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/) });

/**
 * Relays a transaction the user already signed in their wallet to Solana through
 * the server's RPC (browsers often can't use keyed or rate-limited RPCs), and
 * reports its status. The server never signs anything here.
 */
export const txRoutes: FastifyPluginAsync<AppDeps> = async (app, { env }) => {
  app.post("/tx/send", async (request) => {
    const { transaction } = SendBody.parse(request.body);
    const signature = await rpc<string>(env.SOLANA_RPC_URL, "sendTransaction", [
      transaction,
      { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 5 },
    ]);
    return { signature };
  });

  app.get("/tx/:signature", async (request) => {
    const { signature } = StatusParams.parse(request.params);
    const result = await rpc<{
      value: ({ confirmationStatus: string | null; err: unknown } | null)[];
    }>(env.SOLANA_RPC_URL, "getSignatureStatuses", [
      [signature],
      { searchTransactionHistory: false },
    ]);
    const status = result.value[0];
    if (!status) return { signature, status: "pending" as const };
    if (status.err)
      return { signature, status: "failed" as const, error: JSON.stringify(status.err) };
    return { signature, status: (status.confirmationStatus ?? "processed") as string };
  });
};
