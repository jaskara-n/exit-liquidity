import { tokenPriceSnapshots, watchlistItems } from "@exit-liquidity/db";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { AppDeps } from "../app.ts";
import type { Sessions } from "../auth/session.ts";
import { isSolanaAddress } from "../lib/solana.ts";

const TokenAddress = z.string().refine(isSolanaAddress, "Not a Solana address");
const AddBody = z.object({ tokenAddress: TokenAddress });
const RemoveParams = z.object({ tokenAddress: TokenAddress });

/** Everything here is stored under the signed-in wallet address. */
export const watchlistRoutes: FastifyPluginAsync<AppDeps & { sessions: Sessions }> = async (
  app,
  { db, coingecko, pricesQueue, sessions },
) => {
  app.addHook("preHandler", sessions.requireWallet);

  app.get("/me/watchlist", async (request) => {
    const items = await db
      .select()
      .from(watchlistItems)
      .where(eq(watchlistItems.walletAddress, request.wallet))
      .orderBy(asc(watchlistItems.createdAt));

    const tokenAddresses = items.map((i) => i.tokenAddress);
    const latest = tokenAddresses.length
      ? await db
          .selectDistinctOn([tokenPriceSnapshots.tokenAddress])
          .from(tokenPriceSnapshots)
          .where(inArray(tokenPriceSnapshots.tokenAddress, tokenAddresses))
          .orderBy(tokenPriceSnapshots.tokenAddress, desc(tokenPriceSnapshots.fetchedAt))
      : [];
    const latestByToken = new Map(latest.map((s) => [s.tokenAddress, s]));

    return {
      items: items.map((item) => {
        const snapshot = latestByToken.get(item.tokenAddress);
        return {
          tokenAddress: item.tokenAddress,
          name: item.tokenName,
          symbol: item.tokenSymbol,
          addedAt: item.createdAt,
          priceUsd: snapshot ? Number(snapshot.priceUsd) : null,
          priceUpdatedAt: snapshot?.fetchedAt ?? null,
        };
      }),
      source: "CoinGecko API",
    };
  });

  app.post("/me/watchlist", async (request, reply) => {
    const { tokenAddress } = AddBody.parse(request.body);

    // Only tokens CoinGecko tracks can be watched: every number must come from CoinGecko.
    const token = await coingecko.getSolanaToken(tokenAddress);
    if (!token) {
      return reply
        .code(404)
        .send({ error: "not_tracked", message: "This token is not tracked by CoinGecko" });
    }

    await db
      .insert(watchlistItems)
      .values({
        walletAddress: request.wallet,
        tokenAddress,
        tokenName: token.name,
        tokenSymbol: token.symbol,
      })
      .onConflictDoNothing();

    await pricesQueue.add("snapshot-token", { tokenAddress });

    return reply.code(201).send({ tokenAddress, name: token.name, symbol: token.symbol });
  });

  app.delete("/me/watchlist/:tokenAddress", async (request, reply) => {
    const { tokenAddress } = RemoveParams.parse(request.params);
    await db
      .delete(watchlistItems)
      .where(
        and(
          eq(watchlistItems.walletAddress, request.wallet),
          eq(watchlistItems.tokenAddress, tokenAddress),
        ),
      );
    return reply.code(204).send();
  });
};
