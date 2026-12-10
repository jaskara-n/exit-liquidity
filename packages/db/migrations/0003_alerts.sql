CREATE TABLE "push_subscriptions" (
	"endpoint" text PRIMARY KEY NOT NULL,
	"wallet_address" varchar(44) NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alert_settings" (
	"wallet_address" varchar(44) PRIMARY KEY NOT NULL,
	"liquidity_pulled" boolean DEFAULT true NOT NULL,
	"pool_moved" boolean DEFAULT true NOT NULL,
	"pool_move_pct" integer DEFAULT 25 NOT NULL,
	"whale_sells" boolean DEFAULT true NOT NULL,
	"whale_min_usd" integer DEFAULT 5000 NOT NULL,
	"daily_digest" boolean DEFAULT true NOT NULL,
	"digest_hour_utc" integer DEFAULT 13 NOT NULL,
	"stop_losses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "value_snapshots" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "value_snapshots_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"wallet_address" varchar(44) NOT NULL,
	"shown_usd" numeric(30, 2) NOT NULL,
	"real_usd" numeric(30, 2) NOT NULL,
	"tokens" jsonb NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alert_marks" (
	"wallet_address" varchar(44) NOT NULL,
	"key" text NOT NULL,
	"fired_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_marks_wallet_address_key_pk" PRIMARY KEY("wallet_address","key")
);
--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_wallet_address_wallets_address_fk" FOREIGN KEY ("wallet_address") REFERENCES "public"."wallets"("address") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "alert_settings" ADD CONSTRAINT "alert_settings_wallet_address_wallets_address_fk" FOREIGN KEY ("wallet_address") REFERENCES "public"."wallets"("address") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "value_snapshots" ADD CONSTRAINT "value_snapshots_wallet_address_wallets_address_fk" FOREIGN KEY ("wallet_address") REFERENCES "public"."wallets"("address") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "alert_marks" ADD CONSTRAINT "alert_marks_wallet_address_wallets_address_fk" FOREIGN KEY ("wallet_address") REFERENCES "public"."wallets"("address") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "push_subscriptions_wallet_idx" ON "push_subscriptions" USING btree ("wallet_address");
--> statement-breakpoint
CREATE INDEX "value_snapshots_wallet_taken_idx" ON "value_snapshots" USING btree ("wallet_address","taken_at" DESC NULLS LAST);
