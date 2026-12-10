import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { CoinGeckoClient, Pool, TokenMarket } from "@exit-liquidity/coingecko";
import { planAddress } from "@exit-liquidity/exit-guard";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";

import { buildApp } from "../app.ts";
import { fakeRedis, fakeRpc, testEnv } from "../test-helpers.ts";
import { classifyAccounts, type CleanupCandidate } from "./cleanup.ts";

const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const PROGRAM = "CzssWzKrV6w9w8VTtAMyESwBirHW3HSCvnGEwkagUV8h";
const WALLET = Keypair.generate().publicKey.toBase58();
const key = () => Keypair.generate().publicKey.toBase58();

const LIVE = key(); // priced, liquid, worth $500: left alone
const DUST = key(); // priced, worth cents: low value
const DEAD = key(); // no CoinGecko price
const DRY = key(); // priced but no pool liquidity
const PLAN = key(); // delegated to its auto plan
const EMPTY = key();
const FROZEN = key();

const planDelegate = planAddress(
  new PublicKey(PROGRAM),
  new PublicKey(WALLET),
  new PublicKey(PLAN),
).toBase58();

interface Acct {
  mint: string;
  amount: string;
  decimals?: number;
  state?: string;
  delegate?: string;
}
const accounts: Record<string, Acct> = {};
const acct = (a: Acct) => {
  const address = key();
  accounts[address] = a;
  return address;
};
const liveAcct = acct({ mint: LIVE, amount: "500000000" });
const dustAcct = acct({ mint: DUST, amount: "1000000" });
const deadAcct = acct({ mint: DEAD, amount: "7000000000" });
const dryAcct = acct({ mint: DRY, amount: "3000000" });
const planAcct = acct({ mint: PLAN, amount: "9000000", delegate: planDelegate });
const emptyAcct = acct({ mint: EMPTY, amount: "0" });
const frozenAcct = acct({ mint: FROZEN, amount: "0", state: "frozen" });
// Many empty accounts, to check batching into several transactions.
const extraEmpty = Array.from({ length: 9 }, () => acct({ mint: key(), amount: "0" }));

const rpc = await fakeRpc((method, params) => {
  switch (method) {
    case "getTokenAccountsByOwner": {
      const filter = params[1] as { programId: string };
      if (filter.programId !== TOKEN) return { value: [] };
      return {
        value: Object.entries(accounts).map(([pubkey, a]) => ({
          pubkey,
          account: {
            lamports: 2_039_280,
            data: {
              parsed: {
                info: {
                  mint: a.mint,
                  state: a.state ?? "initialized",
                  delegate: a.delegate,
                  tokenAmount: {
                    amount: a.amount,
                    decimals: a.decimals ?? 6,
                    uiAmountString: String(Number(a.amount) / 10 ** (a.decimals ?? 6)),
                  },
                },
              },
            },
          },
        })),
      };
    }
    case "getLatestBlockhash":
      return {
        value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 99 },
      };
    case "getFeeForMessage":
      return { value: 5_000 };
    default:
      throw new Error(`unexpected ${method}`);
  }
});

const pool = (mint: string, reserveUsd: number): Pool =>
  ({
    address: `pool-${mint}`,
    baseTokenAddress: mint,
    quoteTokenAddress: "So11111111111111111111111111111111111111112",
    baseTokenPriceUsd: 1,
    reserveUsd,
  }) as Pool;
const market = (mint: string, priceUsd: number, reserveUsd: number): TokenMarket =>
  ({
    address: mint,
    symbol: mint.slice(0, 4),
    priceUsd,
    pools: [pool(mint, reserveUsd)],
  }) as TokenMarket;
const markets = new Map<string, TokenMarket>([
  [LIVE, market(LIVE, 1, 1_000_000)],
  [DUST, market(DUST, 0.2, 50_000)],
  [DRY, market(DRY, 2, 0)],
  [PLAN, market(PLAN, 1, 1_000_000)],
]);
const coingecko = {
  async getTokenMarkets(addresses: readonly string[]) {
    return new Map(addresses.flatMap((a) => (markets.has(a) ? [[a, markets.get(a)!]] : [])));
  },
} as unknown as CoinGeckoClient;

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => {
  app = await buildApp({
    env: testEnv({ SOLANA_RPC_URL: rpc.url, EXIT_GUARD_PROGRAM_ID: PROGRAM }),
    db: {} as never,
    redis: fakeRedis() as never,
    pricesQueue: {} as never,
    coingecko,
  });
});
after(async () => {
  await app.close();
  await rpc.close();
});

describe("clean up", () => {
  it("sorts accounts into empty, dead and low value, and leaves the rest alone", async () => {
    const response = await app.inject({ method: "GET", url: `/wallets/${WALLET}/cleanup` });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json() as {
      accounts: CleanupCandidate[];
      skipped: { address: string; reason: string }[];
      totalRentLamports: number;
      source: string;
    };
    const kindOf = (address: string) => body.accounts.find((a) => a.address === address)?.kind;
    assert.equal(kindOf(emptyAcct), "empty");
    assert.equal(kindOf(deadAcct), "dead");
    assert.equal(kindOf(dryAcct), "dead");
    assert.equal(kindOf(dustAcct), "low_value");
    assert.equal(kindOf(liveAcct), undefined, "a token worth selling is never offered for burning");
    assert.equal(kindOf(planAcct), undefined);
    assert.equal(kindOf(frozenAcct), undefined);
    const skipped = new Map(body.skipped.map((s) => [s.address, s.reason]));
    assert.match(skipped.get(planAcct) ?? "", /auto plan/);
    assert.match(skipped.get(frozenAcct) ?? "", /Frozen/);
    assert.equal(body.totalRentLamports, body.accounts.length * 2_039_280);
    assert.equal(body.source, "CoinGecko API");
  });

  it("builds burn + close transactions the wallet signs, in batches", async () => {
    const chosen = [deadAcct, emptyAcct, ...extraEmpty];
    const response = await app.inject({
      method: "POST",
      url: "/cleanup/prepare",
      payload: { wallet: WALLET, accounts: chosen },
    });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json() as {
      transactions: { transaction: string; accounts: string[] }[];
      rentLamports: number;
      networkFeeLamports: number;
    };
    assert.equal(body.transactions.length, 2); // 11 accounts, 8 per transaction
    assert.equal(body.rentLamports, 11 * 2_039_280);
    assert.equal(body.networkFeeLamports, 10_000);
    const first = Transaction.from(Buffer.from(body.transactions[0]!.transaction, "base64"));
    assert.equal(first.feePayer?.toBase58(), WALLET);
    // Dead token: burn (15 = BurnChecked) then close (9); empty: close only.
    const ops = first.instructions.map((ix) => ix.data[0]);
    assert.deepEqual(ops.slice(0, 3), [15, 9, 9]);
    assert.ok(first.instructions.every((ix) => ix.programId.toBase58() === TOKEN));
    assert.deepEqual(body.transactions.flatMap((t) => t.accounts).sort(), [...chosen].sort());
  });

  it("refuses an account that can't be cleaned up", async () => {
    for (const account of [liveAcct, planAcct, frozenAcct]) {
      const response = await app.inject({
        method: "POST",
        url: "/cleanup/prepare",
        payload: { wallet: WALLET, accounts: [account] },
      });
      assert.equal(response.statusCode, 400, account);
      assert.equal(response.json().error, "not_cleanable");
    }
  });

  it("keeps wrapped SOL, NFTs and accounts with withheld fees", () => {
    const base = {
      programId: TOKEN,
      lamports: 2_039_280,
      delegate: null,
      delegatedRawAmount: null,
      isFrozen: false,
      isNative: false,
      hasWithheldFees: false,
    };
    const { candidates, skipped } = classifyAccounts({
      accounts: [
        {
          ...base,
          address: "a",
          mint: "So11111111111111111111111111111111111111112",
          rawAmount: "5",
          decimals: 9,
          amount: 5e-9,
          isNative: true,
        },
        { ...base, address: "b", mint: "nft", rawAmount: "1", decimals: 0, amount: 1 },
        {
          ...base,
          address: "c",
          mint: "fee",
          rawAmount: "0",
          decimals: 6,
          amount: 0,
          hasWithheldFees: true,
        },
      ],
      markets: new Map(),
      planDelegates: new Set(),
    });
    assert.deepEqual(candidates, []);
    assert.deepEqual(
      skipped.map((s) => s.address),
      ["a", "b", "c"],
    );
  });
});
