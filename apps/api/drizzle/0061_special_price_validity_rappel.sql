ALTER TABLE "customer_prices" ADD COLUMN "mode" varchar(10) DEFAULT 'PRICE' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customer_prices" ADD COLUMN "start_date" date;
--> statement-breakpoint
ALTER TABLE "customer_prices" ADD COLUMN "end_date" date;
--> statement-breakpoint
ALTER TABLE "customer_contracts" ADD COLUMN "partner_id" uuid REFERENCES "partners"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "customer_contracts" ADD COLUMN "rappel_mode" varchar(10) DEFAULT 'TIERS' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customer_contracts" ADD COLUMN "rappel_pct" numeric(5, 2) DEFAULT '0' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customer_contracts" ADD COLUMN "rappel_step" numeric(18, 2) DEFAULT '0' NOT NULL;
