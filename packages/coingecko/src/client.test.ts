import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CoinGeckoError, createCoinGeckoClient, MAX_ADDRESSES_PER_PRICE_CALL } from "./client.ts";

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

interface Call {
  url: string;
  headers: Record<string, string>;
}

function fakeFetch(respond: (url: string) => Response) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, headers: init?.headers as Record<string, string> });
    return respond(url);
  };
  return { fetch, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("createCoinGeckoClient", () => {
  it("uses the pro host and sends the key in a header, not the URL", async () => {
    const { fetch, calls } = fakeFetch(() => json({ data: { attributes: { token_prices: {} } } }));
    const client = createCoinGeckoClient({ apiKey: "CG-secret", plan: "pro", fetch });

    await client.getSolanaTokenPrices([BONK]);

    assert.equal(calls.length, 1);
    assert.ok(calls[0]!.url.startsWith("https://pro-api.coingecko.com/api/v3/"));
    assert.ok(!calls[0]!.url.includes("CG-secret"));
    assert.equal(calls[0]!.headers["x-cg-pro-api-key"], "CG-secret");
  });

  it("uses the demo host and header for the demo plan", async () => {
    const { fetch, calls } = fakeFetch(() => json({ data: { attributes: { token_prices: {} } } }));
    const client = createCoinGeckoClient({ apiKey: "CG-demo", plan: "demo", fetch });

    await client.getSolanaTokenPrices([BONK]);

    assert.ok(calls[0]!.url.startsWith("https://api.coingecko.com/api/v3/"));
    assert.equal(calls[0]!.headers["x-cg-demo-api-key"], "CG-demo");
  });

  it("refuses to start without a key", () => {
    assert.throws(() => createCoinGeckoClient({ apiKey: "", plan: "pro" }));
  });

  it("maps an on-chain token and returns null for untracked tokens", async () => {
    const { fetch } = fakeFetch((url) =>
      url.endsWith(BONK)
        ? json({
            data: {
              attributes: {
                address: BONK,
                name: "Bonk",
                symbol: "BONK",
                image_url: "missing.png",
                price_usd: "0.0000215",
                total_reserve_in_usd: "1234567.89",
                volume_usd: { h24: "42" },
              },
            },
          })
        : json({ errors: [{ status: "404" }] }, 404),
    );
    const client = createCoinGeckoClient({ apiKey: "k", plan: "pro", fetch });

    assert.deepEqual(await client.getSolanaToken(BONK), {
      address: BONK,
      name: "Bonk",
      symbol: "BONK",
      imageUrl: null,
      priceUsd: 0.0000215,
      liquidityUsd: 1234567.89,
      volume24hUsd: 42,
    });
    assert.equal(await client.getSolanaToken("Unknown1111111111111111111111111111111111"), null);
  });

  it("batches price lookups and restores case-sensitive addresses", async () => {
    const addresses = Array.from(
      { length: MAX_ADDRESSES_PER_PRICE_CALL + 1 },
      (_, i) => `${BONK.slice(0, -2)}${String(i).padStart(2, "0")}`,
    );
    const { fetch, calls } = fakeFetch((url) => {
      const requested = decodeURIComponent(url.split("/token_price/")[1]!).split(",");
      return json({
        data: {
          attributes: {
            token_prices: Object.fromEntries(requested.map((a) => [a.toLowerCase(), "1.5"])),
          },
        },
      });
    });
    const client = createCoinGeckoClient({ apiKey: "k", plan: "pro", fetch });

    const prices = await client.getSolanaTokenPrices(addresses);

    assert.equal(calls.length, 2);
    assert.equal(prices.size, addresses.length);
    assert.equal(prices.get(addresses[0]!), 1.5);
  });

  it("throws CoinGeckoError without leaking the key on failure", async () => {
    const { fetch } = fakeFetch(() => json({ error: "rate limited" }, 429));
    const client = createCoinGeckoClient({ apiKey: "CG-secret", plan: "pro", fetch });

    await assert.rejects(client.getSolanaToken(BONK), (error: unknown) => {
      assert.ok(error instanceof CoinGeckoError);
      assert.equal(error.status, 429);
      assert.ok(!error.message.includes("CG-secret"));
      return true;
    });
  });
});
