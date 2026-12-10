import { routeFees } from "@exit-liquidity/jupiter";
import { analyseExit, liquidPools, splitAcrossPools } from "@exit-liquidity/market";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import type { RouteDeps } from "../app.ts";
import { cached } from "../lib/cache.ts";
import { getMarket, getMarkets, MARKET_TTL_SECONDS } from "../lib/markets.ts";
import { getTokenBalance } from "../lib/balances.ts";
import {
  accountExists,
  associatedTokenAddress,
  getFeeForTransaction,
  getMintDecimals,
  isSolanaAddress,
  rentExemptLamports,
  TOKEN_ACCOUNT_BYTES,
  USDC_MINT,
  WSOL_MINT,
} from "../lib/solana.ts";
import { SOURCE } from "./wallets.ts";

const Address = z.string().refine(isSolanaAddress, "Not a Solana address");
const ExitParams = z.object({ address: Address, mint: Address });

const PrepareBody = z.object({
  wallet: Address,
  mint: Address,
  /** Raw integer amount of the token to sell. */
  amountRaw: z.string().regex(/^[1-9]\d*$/, "Amount must be a positive integer"),
  receive: z.enum(["USDC", "SOL"]).default("USDC"),
  slippageBps: z.coerce.number().int().min(10).max(1_000).default(100),
});

/** Jupiter's live quote is shown as the confirmed amount; flag it when CoinGecko's estimate differs by more. */
export const QUOTE_WARNING_THRESHOLD = 0.05;

/** Every pool CoinGecko lists for a token (first page, 20 pools), cached with the market data. */
export async function getAllPools(deps: RouteDeps, mint: string) {
  return cached(deps.redis, `cg:pools:${mint}`, MARKET_TTL_SECONDS, () =>
    deps.coingecko.getTokenPools(mint, 1),
  );
}

export const exitRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  /** Exit options for one token in a wallet, with dollar amounts, compared with dumping now. */
  app.get("/wallets/:address/tokens/:mint/exit-options", async (request, reply) => {
    const { address, mint } = ExitParams.parse(request.params);
    const [market, balance] = await Promise.all([
      getMarket(deps, mint),
      getTokenBalance(deps.env.SOLANA_RPC_URL, address, mint),
    ]);
    if (!market || market.priceUsd === null) {
      return reply
        .code(404)
        .send({ error: "not_tracked", message: "This token is not tracked by CoinGecko" });
    }
    const pools = await getAllPools(deps, mint);
    const analysis = analyseExit({
      amount: balance.sellableAmount,
      priceUsd: market.priceUsd,
      pools: liquidPools(mint, pools.length > 0 ? pools : market.pools),
    });
    return {
      token: {
        address: mint,
        name: market.name,
        symbol: market.symbol,
        imageUrl: market.imageUrl,
        priceUsd: market.priceUsd,
        decimals: balance.decimals,
        liquidityUsd: market.liquidityUsd,
        volume24hUsd: market.volume24hUsd,
      },
      balance,
      analysis,
      asOf: new Date().toISOString(),
      source: SOURCE,
    };
  });

  /**
   * Manual sell, step 1: Jupiter's live quote and the unsigned sale transaction for
   * the user's own wallet, compared with CoinGecko's estimate for the same amount,
   * plus every cost the user pays. Nothing is signed or sent here.
   */
  app.post("/sell/prepare", async (request, reply) => {
    const body = PrepareBody.parse(request.body);
    const rpcUrl = deps.env.SOLANA_RPC_URL;
    const outputMint = body.receive === "SOL" ? WSOL_MINT : USDC_MINT;
    if (outputMint === body.mint) {
      return reply
        .code(400)
        .send({ error: "same_token", message: "Pick a different token to receive." });
    }

    const [balance, market] = await Promise.all([
      getTokenBalance(rpcUrl, body.wallet, body.mint),
      getMarket(deps, body.mint),
    ]);
    if (!market || market.priceUsd === null) {
      return reply
        .code(404)
        .send({ error: "not_tracked", message: "This token is not tracked by CoinGecko" });
    }
    if (BigInt(body.amountRaw) > BigInt(balance.sellableRawAmount)) {
      return reply
        .code(400)
        .send({ error: "insufficient", message: "That is more than this wallet can sell." });
    }

    const quote = await deps.jupiter.quote({
      inputMint: body.mint,
      outputMint,
      amount: body.amountRaw,
      slippageBps: body.slippageBps,
    });
    const swap = await deps.jupiter.swap({ quote, userPublicKey: body.wallet });

    const fees = routeFees(quote);
    const [outDecimals, prices, pools, networkFeeLamports, needsOutAccount, accountRent] =
      await Promise.all([
        getMintDecimals(rpcUrl, outputMint),
        getMarkets(deps, [...new Set([outputMint, WSOL_MINT, ...fees.keys()])]),
        getAllPools(deps, body.mint),
        getFeeForTransaction(rpcUrl, swap.swapTransaction),
        // Jupiter delivers USDC to the associated account and creates it when missing.
        outputMint === WSOL_MINT
          ? Promise.resolve(false)
          : accountExists(rpcUrl, associatedTokenAddress(body.wallet, outputMint)).then(
              (exists) => !exists,
            ),
        rentExemptLamports(rpcUrl, TOKEN_ACCOUNT_BYTES),
      ]);

    const amount = Number(body.amountRaw) / 10 ** balance.decimals;
    const solPrice = prices.get(WSOL_MINT)?.priceUsd ?? null;
    const outPrice = prices.get(outputMint)?.priceUsd ?? null;
    const outAmount = Number(quote.outAmount) / 10 ** outDecimals;
    const minOutAmount = Number(quote.otherAmountThreshold) / 10 ** outDecimals;
    const jupiterUsd = outPrice === null ? null : outAmount * outPrice;

    const sellValue = amount * market.priceUsd;
    const usable = liquidPools(body.mint, pools.length > 0 ? pools : market.pools);
    const coingeckoUsd = Math.min(sellValue, splitAcrossPools(sellValue, usable).receiveUsd);
    const differencePct =
      jupiterUsd === null || coingeckoUsd <= 0 ? null : (jupiterUsd - coingeckoUsd) / coingeckoUsd;

    // Route fees are in each leg's fee mint; mints CoinGecko can't price are left out of the sum.
    let swapFeesUsd: number | null = fees.size > 0 ? 0 : null;
    for (const [feeMint, raw] of fees) {
      const m = feeMint === body.mint ? market : prices.get(feeMint);
      const decimals = feeMint === body.mint ? balance.decimals : (m?.decimals ?? null);
      if (!m?.priceUsd || decimals === null || swapFeesUsd === null) continue;
      swapFeesUsd += (Number(raw) / 10 ** decimals) * m.priceUsd;
    }

    const toSol = (lamports: number) => lamports / 1e9;
    const toUsd = (lamports: number) => (solPrice === null ? null : toSol(lamports) * solPrice);
    const accountRentLamports = needsOutAccount ? accountRent : 0;

    return {
      sell: { mint: body.mint, symbol: market.symbol, amount, amountRaw: body.amountRaw },
      receive: {
        mint: outputMint,
        symbol: body.receive,
        amount: outAmount,
        minAmount: minOutAmount,
        slippageBps: body.slippageBps,
      },
      jupiter: {
        outUsd: jupiterUsd,
        priceImpactPct: Number(quote.priceImpactPct),
        route: quote.routePlan.map((leg) => ({
          label: leg.swapInfo.label ?? "AMM",
          percent: leg.percent,
        })),
        contextSlot: quote.contextSlot ?? null,
      },
      coingecko: { estimateUsd: coingeckoUsd, shownValueUsd: sellValue, priceUsd: market.priceUsd },
      differencePct,
      warning:
        differencePct !== null && Math.abs(differencePct) > QUOTE_WARNING_THRESHOLD
          ? `Jupiter's live quote is ${(Math.abs(differencePct) * 100).toFixed(1)}% ${
              differencePct < 0 ? "below" : "above"
            } CoinGecko's estimate for this sale.`
          : null,
      costs: {
        networkFeeSol: toSol(networkFeeLamports),
        networkFeeUsd: toUsd(networkFeeLamports),
        priorityFeeSol: toSol(swap.prioritizationFeeLamports),
        accountRentSol: toSol(accountRentLamports),
        accountRentUsd: toUsd(accountRentLamports),
        swapFeesUsd,
      },
      transaction: swap.swapTransaction,
      lastValidBlockHeight: swap.lastValidBlockHeight,
      source: SOURCE,
    };
  });
};
