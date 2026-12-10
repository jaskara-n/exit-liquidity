import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/** Base58 Solana addresses are 32–44 characters. */
const solanaAddress = (name: string) => varchar(name, { length: 44 });
const at = (name: string) => timestamp(name, { withTimezone: true });

/** A connected wallet is the account: there is no other user record. */
export const wallets = pgTable("wallets", {
  address: solanaAddress("address").primaryKey(),
  createdAt: at("created_at").notNull().defaultNow(),
  lastSignInAt: at("last_sign_in_at").notNull().defaultNow(),
  /** When the wallet accepted the "this program has not been audited" notice. */
  autoNoticeAcceptedAt: at("auto_notice_accepted_at"),
});

export type AutoPlanStatus =
  | "awaiting_signature"
  | "active"
  | "paused"
  | "completed"
  | "cancelled"
  | "expired"
  | "permission_removed";

/**
 * Auto exit plans. The on-chain Plan account (exit-guard program) holds the
 * lowest prices and size limit; this row holds the schedule and status.
 */
export const autoPlans = pgTable(
  "auto_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    walletAddress: solanaAddress("wallet_address")
      .notNull()
      .references(() => wallets.address, { onDelete: "cascade" }),
    mint: solanaAddress("mint").notNull(),
    symbol: text("symbol").notNull(),
    decimals: integer("decimals").notNull(),
    outputMint: solanaAddress("output_mint").notNull(),
    planAddress: solanaAddress("plan_address").notNull(),
    /** The token account the plan may sell from (the SPL delegate approval is on it). */
    ownerInputAccount: solanaAddress("owner_input_account").notNull(),
    ownerOutputAccount: solanaAddress("owner_output_account").notNull(),
    sizeLimitRaw: numeric("size_limit_raw", { precision: 39, scale: 0 }).notNull(),
    expiresAt: at("expires_at").notNull(),
    status: text("status").$type<AutoPlanStatus>().notNull(),
    statusReason: text("status_reason"),
    /** Total pool liquidity (USD, CoinGecko) when the plan started; a 30% drop pauses it. */
    liquidityBaselineUsd: numeric("liquidity_baseline_usd", { precision: 30, scale: 2 }).notNull(),
    createSignature: text("create_signature"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("auto_plans_wallet_idx").on(t.walletAddress),
    index("auto_plans_status_idx").on(t.status),
  ],
);

export type AutoPartStatus =
  "scheduled" | "executing" | "done" | "waiting_price" | "failed" | "cancelled";

export const autoPlanParts = pgTable(
  "auto_plan_parts",
  {
    planId: uuid("plan_id")
      .notNull()
      .references(() => autoPlans.id, { onDelete: "cascade" }),
    partIndex: integer("part_index").notNull(),
    amountRaw: numeric("amount_raw", { precision: 39, scale: 0 }).notNull(),
    minOutRaw: numeric("min_out_raw", { precision: 39, scale: 0 }).notNull(),
    /** The user's lowest price, USDC per whole token, as typed. */
    lowestPrice: text("lowest_price").notNull(),
    dueAt: at("due_at").notNull(),
    status: text("status").$type<AutoPartStatus>().notNull().default("scheduled"),
    signature: text("signature"),
    outRaw: numeric("out_raw", { precision: 39, scale: 0 }),
    /** Runs scheduled for this part so far (each run has its own job id). */
    attempts: integer("attempts").notNull().default(0),
    /** Runs that failed for a reason other than the price; the part fails after 5. */
    errors: integer("errors").notNull().default(0),
    lastError: text("last_error"),
    executedAt: at("executed_at"),
  },
  (t) => [primaryKey({ columns: [t.planId, t.partIndex] })],
);

/** Everything the app told a wallet: plan pauses, alerts, digests. Push is sent from these. */
export const notifications = pgTable(
  "notifications",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    walletAddress: solanaAddress("wallet_address")
      .notNull()
      .references(() => wallets.address, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    url: text("url"),
    data: jsonb("data"),
    createdAt: at("created_at").notNull().defaultNow(),
    pushedAt: at("pushed_at"),
  },
  (t) => [index("notifications_wallet_created_idx").on(t.walletAddress, t.createdAt.desc())],
);

export const watchlistItems = pgTable(
  "watchlist_items",
  {
    walletAddress: solanaAddress("wallet_address")
      .notNull()
      .references(() => wallets.address, { onDelete: "cascade" }),
    tokenAddress: solanaAddress("token_address").notNull(),
    tokenName: text("token_name").notNull(),
    tokenSymbol: text("token_symbol").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.walletAddress, t.tokenAddress] })],
);

/** Browser push endpoints (Web Push) for a wallet's devices. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    endpoint: text("endpoint").primaryKey(),
    walletAddress: solanaAddress("wallet_address")
      .notNull()
      .references(() => wallets.address, { onDelete: "cascade" }),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("push_subscriptions_wallet_idx").on(t.walletAddress)],
);

export interface StopLoss {
  mint: string;
  symbol: string;
  /** Alert when the token's real value ("if you sold now") falls below this. */
  belowUsd: number;
}

/** Which alerts a wallet wants. A row exists once the wallet saved its settings. */
export const alertSettings = pgTable("alert_settings", {
  walletAddress: solanaAddress("wallet_address")
    .primaryKey()
    .references(() => wallets.address, { onDelete: "cascade" }),
  liquidityPulled: boolean("liquidity_pulled").notNull().default(true),
  poolMoved: boolean("pool_moved").notNull().default(true),
  poolMovePct: integer("pool_move_pct").notNull().default(25),
  whaleSells: boolean("whale_sells").notNull().default(true),
  whaleMinUsd: integer("whale_min_usd").notNull().default(5_000),
  dailyDigest: boolean("daily_digest").notNull().default(true),
  digestHourUtc: integer("digest_hour_utc").notNull().default(13),
  stopLosses: jsonb("stop_losses").$type<StopLoss[]>().notNull().default([]),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

/** Shown value vs real value ("if you sold now") of a wallet over time, from CoinGecko. */
export const valueSnapshots = pgTable(
  "value_snapshots",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    walletAddress: solanaAddress("wallet_address")
      .notNull()
      .references(() => wallets.address, { onDelete: "cascade" }),
    shownUsd: numeric("shown_usd", { precision: 30, scale: 2 }).notNull(),
    realUsd: numeric("real_usd", { precision: 30, scale: 2 }).notNull(),
    /** Per token: { mint: { shownUsd, realUsd, liquidityUsd, priceUsd } }. */
    tokens: jsonb("tokens")
      .$type<
        Record<
          string,
          { shownUsd: number; realUsd: number; liquidityUsd: number; priceUsd: number }
        >
      >()
      .notNull(),
    /**
     * "worker" for the alert watcher's own runs (what alerts compare against); "api" for
     * points recorded when the user opens their value history.
     */
    source: text("source").$type<"api" | "worker">().notNull().default("api"),
    takenAt: at("taken_at").notNull().defaultNow(),
  },
  (t) => [index("value_snapshots_wallet_taken_idx").on(t.walletAddress, t.takenAt.desc())],
);

/** When an alert last fired, so the same event is not pushed again every run. */
export const alertMarks = pgTable(
  "alert_marks",
  {
    walletAddress: solanaAddress("wallet_address")
      .notNull()
      .references(() => wallets.address, { onDelete: "cascade" }),
    key: text("key").notNull(),
    firedAt: at("fired_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.walletAddress, t.key] })],
);

/** CoinGecko prices recorded by the worker. */
export const tokenPriceSnapshots = pgTable(
  "token_price_snapshots",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    tokenAddress: solanaAddress("token_address").notNull(),
    priceUsd: numeric("price_usd", { precision: 38, scale: 18 }).notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("token_price_snapshots_token_fetched_idx").on(t.tokenAddress, t.fetchedAt.desc())],
);
