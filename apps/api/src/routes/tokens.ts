import type { SolanaToken } from "@exit-liquidity/coingecko";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { AppDeps } from "../app.ts";
import { isSolanaAddress } from "../lib/solana.ts";

const CACHE_TTL_SECONDS = 30;

const Params = z.object({ address: z.string().refine(isSolanaAddress, "Not a Solana address") });

export const tokenRoutes: FastifyPluginAsync<AppDeps> = async (app, { coingecko, redis }) => {
  /** Token data from CoinGecko, proxied so the API key never leaves the server. */
  app.get("/tokens/:address", async (request, reply) => {
    const { address } = Params.parse(request.params);
    const cacheKey = `cg:token:${address}`;

    const cached = await redis.get(cacheKey);
    let token: SolanaToken | null;
    if (cached) {
      token = JSON.parse(cached) as SolanaToken | null;
    } else {
      token = await coingecko.getSolanaToken(address);
      await redis.set(cacheKey, JSON.stringify(token), "EX", CACHE_TTL_SECONDS);
    }

    if (!token) {
      return reply
        .code(404)
        .send({ error: "not_tracked", message: "This token is not tracked by CoinGecko" });
    }
    return { ...token, source: "CoinGecko API" };
  });
};
