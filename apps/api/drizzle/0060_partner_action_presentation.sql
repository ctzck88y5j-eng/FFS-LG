ALTER TABLE "partner_actions" ADD COLUMN "presentation" jsonb;
--> statement-breakpoint
ALTER TABLE "partner_actions" ADD COLUMN "source" varchar(10) DEFAULT 'manual' NOT NULL;
