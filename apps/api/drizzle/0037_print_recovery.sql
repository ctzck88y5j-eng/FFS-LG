ALTER TABLE "documents" ALTER COLUMN "hash_control" SET DATA TYPE varchar(80);--> statement-breakpoint
ALTER TABLE "documents" ALTER COLUMN "hash_control" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "source_billing" varchar(1) DEFAULT 'P' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "manual_ref" varchar(60);--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "print_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "first_printed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "print_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "first_printed_at" timestamp with time zone;--> statement-breakpoint
UPDATE "documents" SET "print_count" = 1 WHERE "imported" = false;--> statement-breakpoint
UPDATE "receipts" SET "print_count" = 1;--> statement-breakpoint
UPDATE "document_series" s SET "series_kind" = 'F' FROM "companies" c WHERE c."id" = s."company_id" AND c."is_sandbox" = true;
