import { wallets } from "@exit-liquidity/db";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { AppDeps } from "../app.ts";
import type { Sessions } from "../auth/session.ts";
import {
  createSignInRequest,
  SIGN_IN_TTL_SECONDS,
  verifyWalletSignature,
} from "../auth/sign-in.ts";
import { getSolBalance, isSolanaAddress, networkLabel } from "../lib/solana.ts";

const SolanaAddress = z.string().refine(isSolanaAddress, "Not a Solana address");

const NonceBody = z.object({ address: SolanaAddress });
const VerifyBody = z.object({ nonce: z.string().regex(/^[0-9a-f]{32}$/), signature: z.base64() });

const pendingKey = (nonce: string) => `sign-in:${nonce}`;

export const authRoutes: FastifyPluginAsync<AppDeps & { sessions: Sessions }> = async (
  app,
  { db, redis, env, sessions },
) => {
  /** Step 1: issue a one-time message for the wallet to sign. */
  app.post("/auth/nonce", async (request) => {
    const { address } = NonceBody.parse(request.body);
    const signIn = createSignInRequest({
      address,
      webOrigin: env.WEB_ORIGIN,
      chainId: env.SOLANA_NETWORK ? networkLabel(env.SOLANA_NETWORK) : undefined,
    });
    await redis.set(pendingKey(signIn.nonce), JSON.stringify(signIn), "EX", SIGN_IN_TTL_SECONDS);
    return { nonce: signIn.nonce, message: signIn.message };
  });

  /** Step 2: check the signature, create the wallet's account on first sign-in, start a session. */
  app.post("/auth/verify", async (request, reply) => {
    const { nonce, signature } = VerifyBody.parse(request.body);

    // GETDEL makes each nonce single-use, so a captured signature cannot be replayed.
    const pending = await redis.getdel(pendingKey(nonce));
    if (!pending) {
      return reply
        .code(401)
        .send({ error: "expired", message: "Sign-in request expired. Try again." });
    }
    const { address, message } = JSON.parse(pending) as { address: string; message: string };

    if (!verifyWalletSignature(address, message, signature)) {
      return reply
        .code(401)
        .send({ error: "bad_signature", message: "Signature does not match the wallet" });
    }

    await db
      .insert(wallets)
      .values({ address })
      .onConflictDoUpdate({ target: wallets.address, set: { lastSignInAt: new Date() } });

    await sessions.issue(reply, address);
    return { address };
  });

  app.post("/auth/sign-out", async (_request, reply) => {
    sessions.clear(reply);
    return reply.code(204).send();
  });

  app.get("/me", { preHandler: sessions.requireWallet }, async (request) => {
    const solBalance = await getSolBalance(env.SOLANA_RPC_URL, request.wallet).catch(
      (error: unknown) => {
        request.log.warn({ err: error }, "SOL balance lookup failed");
        return null;
      },
    );
    return { address: request.wallet, solBalance };
  });
};
