ALTER TABLE "document_lines" ADD COLUMN "unit_factor" numeric(14, 6) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "units" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "sale_unit" varchar(10) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "purchase_unit" varchar(10) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD COLUMN "unit_factor" numeric(14, 6) DEFAULT '1' NOT NULL;