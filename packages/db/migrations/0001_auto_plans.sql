ALTER TABLE "wallets" ADD COLUMN "auto_notice_accepted_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE "auto_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_address" varchar(44) NOT NULL,
	"mint" varchar(44) NOT NULL,
	"symbol" text NOT NULL,
	"decimals" integer NOT NULL,
	"output_mint" varchar(44) NOT NULL,
	"plan_address" varchar(44) NOT NULL,
	"owner_input_account" varchar(44) NOT NULL,
	"owner_output_account" varchar(44) NOT NULL,
	"size_limit_raw" numeric(39, 0) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"status_reason" text,
	"liquidity_baseline_usd" numeric(30, 2) NOT NULL,
	"create_signature" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auto_plan_parts" (
	"plan_id" uuid NOT NULL,
	"part_index" integer NOT NULL,
	"amount_raw" numeric(39, 0) NOT NULL,
	"min_out_raw" numeric(39, 0) NOT NULL,
	"lowest_price" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"signature" text,
	"out_raw" numeric(39, 0),
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"executed_at" timestamp with time zone,
	CONSTRAINT "auto_plan_parts_plan_id_part_index_pk" PRIMARY KEY("plan_id","part_index")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "notifications_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"wallet_address" varchar(44) NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"url" text,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"pushed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "auto_plans" ADD CONSTRAINT "auto_plans_wallet_address_wallets_address_fk" FOREIGN KEY ("wallet_address") REFERENCES "public"."wallets"("address") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "auto_plan_parts" ADD CONSTRAINT "auto_plan_parts_plan_id_auto_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."auto_plans"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_wallet_address_wallets_address_fk" FOREIGN KEY ("wallet_address") REFERENCES "public"."wallets"("address") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "auto_plans_wallet_idx" ON "auto_plans" USING btree ("wallet_address");
--> statement-breakpoint
CREATE INDEX "auto_plans_status_idx" ON "auto_plans" USING btree ("status");
--> statement-breakpoint
CREATE INDEX "notifications_wallet_created_idx" ON "notifications" USING btree ("wallet_address","created_at" DESC NULLS LAST);
