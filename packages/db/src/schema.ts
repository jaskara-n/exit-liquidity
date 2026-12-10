import {
  bigint,
  index,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";

/** Base58 Solana addresses are 32–44 characters. */
const solanaAddress = (name: string) => varchar(name, { length: 44 });

/** A connected wallet is the account: there is no other user record. */
export const wallets = pgTable("wallets", {
  address: solanaAddress("address").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }).notNull().defaultNow(),
});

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
