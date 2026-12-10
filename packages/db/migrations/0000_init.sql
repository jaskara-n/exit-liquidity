CREATE TABLE "wallets" (
	"address" varchar(44) PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_sign_in_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "watchlist_items" (
	"wallet_address" varchar(44) NOT NULL,
	"token_address" varchar(44) NOT NULL,
	"token_name" text NOT NULL,
	"token_symbol" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watchlist_items_wallet_address_token_address_pk" PRIMARY KEY("wallet_address","token_address")
);
--> statement-breakpoint
CREATE TABLE "token_price_snapshots" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "token_price_snapshots_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"token_address" varchar(44) NOT NULL,
	"price_usd" numeric(38, 18) NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD CONSTRAINT "watchlist_items_wallet_address_wallets_address_fk" FOREIGN KEY ("wallet_address") REFERENCES "public"."wallets"("address") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "token_price_snapshots_token_fetched_idx" ON "token_price_snapshots" USING btree ("token_address","fetched_at" DESC NULLS LAST);
