import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createJupiterClient, JupiterError, routeFees, type Quote } from "./index.ts";

const quote: Quote = {
  inputMint: "In",
  inAmount: "1000",
  outputMint: "Out",
  outAmount: "900",
  otherAmountThreshold: "891",
  swapMode: "ExactIn",
  slippageBps: 100,
  priceImpactPct: "0.05",
  routePlan: [
    {
      swapInfo: {
        ammKey: "a",
        inputMint: "In",
        outputMint: "Mid",
        inAmount: "1000",
        outAmount: "10",
        feeAmount: "3",
        feeMint: "In",
      },
      percent: 100,
    },
    {
      swapInfo: {
        ammKey: "b",
        inputMint: "Mid",
        outputMint: "Out",
        inAmount: "10",
        outAmount: "900",
        feeAmount: "2",
        feeMint: "In",
      },
      percent: 100,
    },
  ],
};

function fake(respond: (url: string, init?: RequestInit) => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return respond(String(input), init);
  };
  return { fetch, calls };
}

describe("jupiter client", () => {
  it("requests a quote with restricted intermediates and an optional key header", async () => {
    const { fetch, calls } = fake(() => Response.json(quote));
    const client = createJupiterClient({
      baseUrl: "https://api.jup.ag/swap/v1/",
      apiKey: "k",
      fetch,
    });
    const q = await client.quote({
      inputMint: "In",
      outputMint: "Out",
      amount: "1000",
      slippageBps: 100,
    });

    assert.equal(q.outAmount, "900");
    const url = new URL(calls[0]!.url);
    assert.equal(url.pathname, "/swap/v1/quote");
    assert.equal(url.searchParams.get("restrictIntermediateTokens"), "true");
    assert.equal((calls[0]!.init!.headers as Record<string, string>)["x-api-key"], "k");
  });

  it("passes the quote back unchanged to /swap and surfaces simulation errors", async () => {
    const { fetch, calls } = fake(() =>
      Response.json({
        swapTransaction: "AA==",
        lastValidBlockHeight: 5,
        simulationError: { error: "slippage" },
      }),
    );
    const client = createJupiterClient({ fetch });
    await assert.rejects(
      client.swap({ quote, userPublicKey: "Me" }),
      (e: unknown) => e instanceof JupiterError && e.code === "SIMULATION_FAILED",
    );
    const body = JSON.parse(String(calls[0]!.init!.body));
    assert.deepEqual(body.quoteResponse, quote);
    assert.equal(body.userPublicKey, "Me");
  });

  it("maps API errors", async () => {
    const { fetch } = fake(() =>
      Response.json({ error: "No route", errorCode: "COULD_NOT_FIND_ANY_ROUTE" }, { status: 400 }),
    );
    const client = createJupiterClient({ fetch });
    await assert.rejects(
      client.quote({ inputMint: "a", outputMint: "b", amount: "1", slippageBps: 50 }),
      (e: unknown) => {
        assert.ok(e instanceof JupiterError);
        assert.equal(e.code, "COULD_NOT_FIND_ANY_ROUTE");
        return true;
      },
    );
  });

  it("sums route fees per mint", () => {
    assert.deepEqual([...routeFees(quote)], [["In", 5n]]);
  });
});
