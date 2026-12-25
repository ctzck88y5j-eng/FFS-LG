ALTER TABLE "document_lines" ADD COLUMN IF NOT EXISTS "cancelled_quantity" numeric(18, 4) DEFAULT '0' NOT NULL;
--> statement-breakpoint
ALTER TABLE "document_lines" ADD COLUMN IF NOT EXISTS "cancel_reason" varchar(200) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "picking_lines" ADD COLUMN IF NOT EXISTS "shortage" numeric(18, 4) DEFAULT '0' NOT NULL;
--> statement-breakpoint
ALTER TABLE "picking_lines" ADD COLUMN IF NOT EXISTS "shortage_action" varchar(8) DEFAULT '' NOT NULL;
