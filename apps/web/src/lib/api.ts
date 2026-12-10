import { API_URL } from "./config";

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    credentials: "include",
    headers: init.body ? { "content-type": "application/json", ...init.headers } : init.headers,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(body?.message ?? `Request failed (${response.status})`, response.status);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export interface Me {
  address: string;
  solBalance: number | null;
}

export interface Token {
  address: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
}

export interface WatchlistItem {
  tokenAddress: string;
  name: string;
  symbol: string;
  addedAt: string;
  priceUsd: number | null;
  priceUpdatedAt: string | null;
}

export interface ValuedHolding {
  mint: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  amount: number;
  priceUsd: number;
  shownValueUsd: number;
  ifSoldNowUsd: number;
  gapUsd: number;
  gapPct: number;
  liquidityUsd: number;
  poolCount: number;
  noLiquidity: boolean;
}

export interface RealValue {
  address: string;
  holdings: ValuedHolding[];
  untracked: string[];
  untrackedCount: number;
  notCheckedCount: number;
  totals: { shownValueUsd: number; ifSoldNowUsd: number; gapUsd: number; gapPct: number };
  asOf: string;
  source: string;
}

const json = (body: unknown) => JSON.stringify(body);

export const api = {
  me: () => request<Me>("/me"),
  requestSignIn: (address: string) =>
    request<{ nonce: string; message: string }>("/auth/nonce", {
      method: "POST",
      body: json({ address }),
    }),
  verifySignIn: (nonce: string, signature: string) =>
    request<{ address: string }>("/auth/verify", {
      method: "POST",
      body: json({ nonce, signature }),
    }),
  signOut: () => request<void>("/auth/sign-out", { method: "POST" }),
  token: (address: string) => request<Token>(`/tokens/${encodeURIComponent(address)}`),
  watchlist: () => request<{ items: WatchlistItem[] }>("/me/watchlist"),
  watch: (tokenAddress: string) =>
    request<void>("/me/watchlist", { method: "POST", body: json({ tokenAddress }) }),
  unwatch: (tokenAddress: string) =>
    request<void>(`/me/watchlist/${encodeURIComponent(tokenAddress)}`, { method: "DELETE" }),
  realValue: (address: string) =>
    request<RealValue>(`/wallets/${encodeURIComponent(address)}/real-value`),
};
