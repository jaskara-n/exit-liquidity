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
  exitOptions: (address: string, mint: string) =>
    request<ExitOptionsResponse>(
      `/wallets/${encodeURIComponent(address)}/tokens/${encodeURIComponent(mint)}/exit-options`,
    ),
  prepareSell: (body: {
    wallet: string;
    mint: string;
    amountRaw: string;
    receive: "USDC" | "SOL";
    slippageBps: number;
  }) => request<PreparedSell>("/sell/prepare", { method: "POST", body: json(body) }),
  /** "guard" relays to the exit-guard program's cluster (auto-mode plans), "app" to the app's. */
  sendTransaction: (transaction: string, network: TxNetwork = "app") =>
    request<{ signature: string }>("/tx/send", {
      method: "POST",
      body: json({ transaction, network }),
    }),
  search: (q: string) =>
    request<{ query: string; results: SearchResult[]; source: string }>(
      `/search?q=${encodeURIComponent(q)}`,
    ),
  check: (mint: string, amountUsd: number) =>
    request<TokenCheck>(`/tokens/${encodeURIComponent(mint)}/check?amount=${amountUsd}`),
  auto: () => request<AutoMode>("/me/auto"),
  acceptAutoNotice: () =>
    request<{ noticeAcceptedAt: string }>("/me/auto/notice", { method: "POST" }),
  createPlan: (body: CreatePlanBody) =>
    request<CreatedPlan>("/me/plans", { method: "POST", body: json(body) }),
  activatePlan: (id: string, signature: string) =>
    request<{ plan: AutoPlanView }>(`/me/plans/${encodeURIComponent(id)}/activate`, {
      method: "POST",
      body: json({ signature }),
    }),
  cancelPlan: (id: string) =>
    request<{
      plan: AutoPlanView;
      transaction: string | null;
      lastValidBlockHeight: number | null;
    }>(`/me/plans/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
  resumePlan: (id: string) =>
    request<{ plan: AutoPlanView }>(`/me/plans/${encodeURIComponent(id)}/resume`, {
      method: "POST",
    }),
  revokePermission: (mint: string) =>
    request<{ transaction: string; lastValidBlockHeight: number; cancelledPlanIds: string[] }>(
      "/me/permissions/revoke",
      { method: "POST", body: json({ mint }) },
    ),
  pushPublicKey: () => request<{ publicKey: string | null }>("/push/public-key"),
  savePushSubscription: (body: PushSubscriptionBody) =>
    request<{ ok: true }>("/me/push/subscriptions", { method: "POST", body: json(body) }),
  deletePushSubscription: (endpoint: string) =>
    request<void>("/me/push/subscriptions", { method: "DELETE", body: json({ endpoint }) }),
  alerts: () => request<AlertSettings>("/me/alerts"),
  saveAlerts: (settings: AlertSettings) =>
    request<AlertSettings>("/me/alerts", { method: "PUT", body: json(settings) }),
  notifications: (limit = 50) =>
    request<{ items: NotificationItem[] }>(`/me/notifications?limit=${limit}`),
  insights: (address: string) =>
    request<WalletInsights>(`/wallets/${encodeURIComponent(address)}/insights`),
  exitLine: (address: string, mint: string) =>
    request<ExitLine>(
      `/wallets/${encodeURIComponent(address)}/tokens/${encodeURIComponent(mint)}/exit-line`,
    ),
  valueHistory: (days = 30) => request<ValueHistory>(`/me/value-history?days=${days}`),
  cleanup: (address: string) =>
    request<CleanupList>(`/wallets/${encodeURIComponent(address)}/cleanup`),
  prepareCleanup: (body: { wallet: string; accounts: string[] }) =>
    request<PreparedCleanup>("/cleanup/prepare", { method: "POST", body: json(body) }),
  reportCard: (address: string) =>
    request<ReportCard>(`/wallets/${encodeURIComponent(address)}/report-card`),
  worstExits: () => request<WorstExits>("/explore/worst-exits"),
  backtest: (mint: string, days = 30) =>
    request<Backtest>(`/explore/backtests/${encodeURIComponent(mint)}?days=${days}`),
  transactionStatus: (signature: string, network: TxNetwork = "app") =>
    request<{ signature: string; status: string; error?: string; blockHeight: number }>(
      `/tx/${encodeURIComponent(signature)}?network=${network}`,
    ),
};

export interface SearchResult {
  mint: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  coingeckoCoinId: string | null;
  listed: boolean;
  marketCapRank: number | null;
}

export interface TokenCheck {
  token: { mint: string; name: string; symbol: string; imageUrl: string | null; priceUsd: number };
  realToken: {
    coingeckoCoinId: string | null;
    listed: boolean;
    listedMint: string | null;
    coinName: string | null;
    marketCapRank: number | null;
  };
  roundTrip: {
    amountUsd: number;
    tokensWorthUsd: number;
    returnUsd: number;
    lossUsd: number;
    lossPct: number;
  };
  safeSizes: { maxLoss: number; amountUsd: number }[];
  health: {
    liquidityUsd: number;
    volume24hUsd: number | null;
    fdvUsd: number | null;
    marketCapUsd: number | null;
    priceChange24hPct: number | null;
    transactions24h: { buys: number; sells: number; buyers: number; sellers: number } | null;
    poolCount: number;
    oldestPoolCreatedAt: string | null;
    lockedLiquidityPct: number | null;
    holdersCount: number | null;
    holdersDistribution: { key: string; label: string; pct: number }[];
    mintable: boolean | null;
    freezable: boolean | null;
    isHoneypot: boolean | null;
    gtScore: number | null;
    gtVerified: boolean | null;
    websites: string[];
    categories: string[];
  };
  pools: {
    address: string;
    name: string;
    dex: string | null;
    reserveUsd: number;
    volume24hUsd: number | null;
  }[];
  asOf: string;
  source: string;
}

export interface PoolSlice {
  poolAddress: string;
  poolName: string;
  dex: string | null;
  share: number;
  sellValueUsd: number;
  receiveUsd: number;
}

export interface ExitOption {
  id: string;
  kind: "dump" | "split" | "over-time" | "slice";
  title: string;
  summary: string;
  sellTokens: number;
  receiveUsd: number;
  vsDumpUsd: number;
  parts: { index: number; tokens: number; afterHours: number; receiveUsd: number }[];
  durationHours: number;
  slices: PoolSlice[];
}

export interface ExitOptionsResponse {
  token: {
    address: string;
    name: string;
    symbol: string;
    imageUrl: string | null;
    priceUsd: number;
    decimals: number;
    liquidityUsd: number | null;
    volume24hUsd: number | null;
  };
  balance: {
    decimals: number;
    rawAmount: string;
    amount: number;
    sellableRawAmount: string;
    sellableAmount: number;
    frozen: boolean;
  };
  analysis: {
    amount: number;
    priceUsd: number;
    shownValueUsd: number;
    dumpNow: ExitOption;
    options: ExitOption[];
    buyFlowUsdPerHour: number;
    poolsUsed: number;
  } | null;
  asOf: string;
  source: string;
}

export interface PreparedSell {
  sell: { mint: string; symbol: string; amount: number; amountRaw: string };
  receive: { mint: string; symbol: string; amount: number; minAmount: number; slippageBps: number };
  jupiter: {
    outUsd: number | null;
    priceImpactPct: number;
    route: { label: string; percent: number }[];
    contextSlot: number | null;
  };
  coingecko: { estimateUsd: number; shownValueUsd: number; priceUsd: number };
  differencePct: number | null;
  warning: string | null;
  costs: {
    networkFeeSol: number;
    networkFeeUsd: number | null;
    priorityFeeSol: number;
    accountRentSol: number;
    accountRentUsd: number | null;
    swapFeesUsd: number | null;
  };
  transaction: string;
  lastValidBlockHeight: number;
  source: string;
}

export type AutoPlanStatus =
  | "awaiting_signature"
  | "active"
  | "paused"
  | "completed"
  | "cancelled"
  | "expired"
  | "permission_removed";

export type AutoPartStatus =
  "scheduled" | "executing" | "done" | "waiting_price" | "failed" | "cancelled";

export interface AutoPartView {
  index: number;
  amountRaw: string;
  /** Decimal string, USDC per whole token. */
  lowestPrice: string;
  minOutRaw: string;
  dueAt: string;
  status: AutoPartStatus;
  signature: string | null;
  outRaw: string | null;
  lastError: string | null;
  executedAt: string | null;
  attempts: number;
}

export interface AutoPlanView {
  id: string;
  mint: string;
  symbol: string;
  decimals: number;
  status: AutoPlanStatus;
  statusReason: string | null;
  planAddress: string;
  sizeLimitRaw: string;
  expiresAt: string;
  createdAt: string;
  liquidityBaselineUsd: number;
  soldRaw: string;
  /** USDC raw (outputDecimals). */
  receivedRaw: string;
  parts: AutoPartView[];
}

export interface AutoMode {
  enabled: boolean;
  disabledReason: string | null;
  /** The exit-guard program's cluster, from the API's EXIT_GUARD_NETWORK. */
  network: string | null;
  /** Null when the API has no EXIT_GUARD_PROGRAM_ID. */
  programId: string | null;
  executor: string | null;
  audited: false;
  noticeAcceptedAt: string | null;
  outputMint: string;
  outputSymbol: "USDC";
  outputDecimals: number;
  plans: AutoPlanView[];
}

export interface CreatePlanBody {
  mint: string;
  sizeLimitRaw: string;
  expiresAt: string;
  parts: { amountRaw: string; lowestPrice: string; dueAt: string }[];
}

export interface CreatedPlan {
  plan: AutoPlanView;
  transaction: string;
  lastValidBlockHeight: number;
  costs: { networkFeeLamports: number; planRentLamports: number; accountRentLamports: number };
}

export interface PushSubscriptionBody {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface StopLoss {
  mint: string;
  symbol: string;
  belowUsd: number;
}

export interface AlertSettings {
  liquidityPulled: boolean;
  poolMoved: boolean;
  poolMovePct: number;
  whaleSells: boolean;
  whaleMinUsd: number;
  dailyDigest: boolean;
  /** 0-23, UTC. */
  digestHourUtc: number;
  stopLosses: StopLoss[];
}

export interface NotificationItem {
  id: number;
  kind: string;
  title: string;
  body: string;
  url: string | null;
  createdAt: string;
  pushedAt: string | null;
}

export interface RiskFactor {
  key: string;
  label: string;
  /** 0-100. */
  value: number;
  weightPct: number;
  detail: string;
}

export interface Risk {
  /** 0-100, higher is riskier. */
  score: number;
  level: "low" | "medium" | "high";
  factors: RiskFactor[];
  tokens: { mint: string; symbol: string; score: number; valueUsd: number; reasons: string[] }[];
}

export interface PnlToken {
  mint: string;
  symbol: string;
  costBasisUsd: number;
  realizedUsd: number;
  shownValueUsd: number;
  realValueUsd: number;
  shownPnlUsd: number;
  realPnlUsd: number;
}

export interface Pnl {
  available: boolean;
  reason: string | null;
  realizedUsd: number | null;
  shownUnrealizedUsd: number | null;
  realUnrealizedUsd: number | null;
  tokens: PnlToken[];
}

export interface WalletInsights {
  risk: Risk;
  pnl: Pnl;
  asOf: string;
  source: "CoinGecko API";
}

export interface ExitLine {
  available: boolean;
  reason: string | null;
  rank: number | null;
  holdersChecked: number;
  aheadCount: number;
  aheadAmount: number;
  aheadValueUsd: number;
  yourAmount: number;
  yourValueUsd: number;
  poolLiquidityUsd: number;
  ifAheadSellFirst: { yourReceiveUsd: number; poolLeftUsd: number } | null;
  distribution: { label: string; percent: number }[];
  source: "CoinGecko API";
}

export interface ValueHistory {
  points: { at: string; shownUsd: number; realUsd: number }[];
  source: "CoinGecko API";
}

export interface CleanupAccount {
  address: string;
  mint: string;
  symbol: string | null;
  programId: string;
  amount: number;
  rawAmount: string;
  decimals: number;
  rentLamports: number;
  kind: "empty" | "dead" | "low_value";
  shownValueUsd: number | null;
  ifSoldNowUsd: number | null;
  reason: string;
}

export interface CleanupList {
  solPriceUsd: number | null;
  accounts: CleanupAccount[];
  skipped: { address: string; mint: string; symbol: string | null; reason: string }[];
  totalRentLamports: number;
  source: "CoinGecko API";
}

export interface PreparedCleanup {
  transactions: { transaction: string; lastValidBlockHeight: number; accounts: string[] }[];
  rentLamports: number;
  networkFeeLamports: number;
}

export interface ReportSale {
  signature: string;
  at: string;
  mint: string;
  symbol: string;
  amount: number;
  receivedUsd: number;
  receivedSymbol: string;
  marketValueUsd: number;
  slippageUsd: number;
  /** Fraction, 0.034 = 3.4%. */
  slippagePct: number;
  priceResolution: "5m" | "1h";
}

export interface ReportCard {
  available: boolean;
  reason: string | null;
  period: { from: string | null; to: string | null };
  transactionsChecked: number;
  sales: ReportSale[];
  totals: {
    sales: number;
    soldUsd: number;
    slippageUsd: number;
    slippagePct: number;
    worst: { signature: string; symbol: string; slippageUsd: number; slippagePct: number } | null;
  };
  habits: {
    inOneGoPct: number;
    inPartsPct: number;
    afterDropCount: number;
    afterDropPct: number;
    medianSaleUsd: number;
    /** 24 counts, index = UTC hour. */
    byHourUtc: number[];
  };
  unpriced: number;
  source: "CoinGecko API";
}

export interface WorstExitToken {
  mint: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  liquidityUsd: number;
  volume24hUsd: number | null;
  /** Percent, CoinGecko style: -12.3 means -12.3%. */
  priceChange24hPct: number | null;
  poolCount: number;
  /** lossPct is a fraction, 0-1. */
  exits: { sizeUsd: number; returnsUsd: number; lossPct: number }[];
}

export interface WorstExits {
  generatedAt: string;
  sizesUsd: number[];
  tokens: WorstExitToken[];
  source: "CoinGecko API";
}

export interface BacktestStrategy {
  key: string;
  label: string;
  returnsUsd: number;
  /** Fraction of positionUsd; negative = gain. */
  lossPct: number;
  soldAt: string[];
}

export interface BacktestDump {
  start: string;
  peakAt: string;
  troughAt: string;
  peakPrice: number;
  troughPrice: number;
  /** Fraction, 0.42 = 42%. */
  dropPct: number;
  strategies: BacktestStrategy[];
}

export interface Backtest {
  available: boolean;
  reason: string | null;
  mint: string;
  symbol: string | null;
  pool: { address: string; name: string } | null;
  candleSeconds: number;
  from: string | null;
  to: string | null;
  positionUsd: number;
  note: string;
  dumps: BacktestDump[];
  source: "CoinGecko API";
}

/** Which cluster a transaction goes to: the app's, or the exit-guard program's. */
export type TxNetwork = "app" | "guard";
