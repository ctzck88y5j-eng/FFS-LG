ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "delivery_day" varchar(15) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "delivery_window_start" varchar(5) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "delivery_window_end" varchar(5) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "delivery_window2_start" varchar(5) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "delivery_window2_end" varchar(5) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customer_sites" ADD COLUMN IF NOT EXISTS "delivery_day" varchar(15) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customer_sites" ADD COLUMN IF NOT EXISTS "delivery_window_start" varchar(5) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customer_sites" ADD COLUMN IF NOT EXISTS "delivery_window_end" varchar(5) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customer_sites" ADD COLUMN IF NOT EXISTS "delivery_window2_start" varchar(5) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customer_sites" ADD COLUMN IF NOT EXISTS "delivery_window2_end" varchar(5) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "delivery_notes" text DEFAULT '' NOT NULL;
