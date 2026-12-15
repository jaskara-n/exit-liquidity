/** Small in-process fakes for route tests: a Solana JSON-RPC server and a Redis subset. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { DEFAULT_PROGRAM_ID } from "@exit-liquidity/exit-guard";

import type { Env } from "./env.ts";

export const testEnv = (overrides: Partial<Env> = {}): Env => ({
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: 0,
  DATABASE_URL: "postgres://unused",
  REDIS_URL: "redis://unused",
  WEB_ORIGIN: "http://localhost:3000",
  COINGECKO_API_KEY: "test-key",
  COINGECKO_API_PLAN: "demo",
  SOLANA_RPC_URL: "http://localhost:8899",
  SESSION_SECRET: "x".repeat(32),
  // Auto mode needs a configured program; tests use the address in the program source.
  EXIT_GUARD_PROGRAM_ID: DEFAULT_PROGRAM_ID,
  ...overrides,
});

export async function fakeRpc(
  handle: (method: string, params: unknown[]) => unknown,
): Promise<{ url: string; calls: string[]; close: () => Promise<void> }> {
  const calls: string[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body) as {
        id: number;
        method: string;
        params: unknown[];
      };
      calls.push(method);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result: handle(method, params) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

/** The Redis commands the API uses, backed by a Map (expiry ignored). */
export function fakeRedis() {
  const store = new Map<string, string>();
  const redis = {
    store,
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async set(key: string, value: string) {
      store.set(key, value);
      return "OK";
    },
    async getdel(key: string) {
      const v = store.get(key) ?? null;
      store.delete(key);
      return v;
    },
    async del(...keys: string[]) {
      keys.forEach((k) => store.delete(k));
      return keys.length;
    },
    async mget(...keys: string[]) {
      return keys.map((k) => store.get(k) ?? null);
    },
    pipeline() {
      const ops: (() => void)[] = [];
      const p = {
        set(key: string, value: string) {
          ops.push(() => store.set(key, value));
          return p;
        },
        async exec() {
          ops.forEach((op) => op());
          return [];
        },
      };
      return p;
    },
  };
  return redis;
}

export function tokenAccount(mint: string, amount: string, decimals: number, lamports = 2_039_280) {
  return {
    pubkey: `acct-${mint}`,
    account: {
      lamports,
      data: {
        parsed: {
          info: {
            mint,
            state: "initialized",
            tokenAmount: {
              amount,
              decimals,
              uiAmountString: String(Number(amount) / 10 ** decimals),
            },
          },
        },
      },
    },
  };
}
