CREATE TABLE "at_series_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"series_id" uuid,
	"action" varchar(10) NOT NULL,
	"environment" varchar(12) NOT NULL,
	"status" varchar(10) NOT NULL,
	"code" varchar(40) DEFAULT '' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"request" text DEFAULT '' NOT NULL,
	"response" text DEFAULT '' NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document_series" ADD COLUMN "series_kind" varchar(1) DEFAULT 'N' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_series" ADD COLUMN "start_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "document_series" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "document_series" ADD COLUMN "at_status" varchar(14) DEFAULT 'POR_COMUNICAR' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_series" ADD COLUMN "communicated_via" varchar(10);--> statement-breakpoint
ALTER TABLE "document_series" ADD COLUMN "communicated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "document_series" ADD COLUMN "finalized_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "document_series" ADD COLUMN "final_last_number" integer;--> statement-breakpoint
ALTER TABLE "document_series" ADD COLUMN "final_justification" text;--> statement-breakpoint
ALTER TABLE "at_series_events" ADD CONSTRAINT "at_series_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "at_series_events" ADD CONSTRAINT "at_series_events_series_id_document_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."document_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "at_series_events_idx" ON "at_series_events" USING btree ("company_id","created_at");--> statement-breakpoint
UPDATE "document_series" SET "at_status" = 'ATIVA', "communicated_via" = 'PORTAL', "communicated_at" = "created_at" WHERE "validation_code" IS NOT NULL AND "validation_code" <> '';--> statement-breakpoint
UPDATE "document_series" SET "at_status" = 'EXTERNA' WHERE "external" = true;--> statement-breakpoint
UPDATE "document_series" SET "start_date" = "created_at"::date;
