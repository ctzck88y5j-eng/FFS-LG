ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "closing_day" varchar(15) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customer_sites" ADD COLUMN IF NOT EXISTS "closing_day" varchar(15) DEFAULT '' NOT NULL;
