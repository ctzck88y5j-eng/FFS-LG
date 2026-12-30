CREATE TABLE "partner_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE cascade,
	"partner_id" uuid NOT NULL REFERENCES "partners"("id") ON DELETE cascade,
	"month" varchar(7) NOT NULL,
	"kind" varchar(30) DEFAULT 'Promoção' NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"products" text DEFAULT '' NOT NULL,
	"start_date" date,
	"end_date" date,
	"attachment_name" varchar(200) DEFAULT '' NOT NULL,
	"attachment_mime" varchar(100) DEFAULT '' NOT NULL,
	"attachment_data" bytea,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "partner_actions_month_idx" ON "partner_actions" ("company_id","month");
--> statement-breakpoint
CREATE TABLE "partner_month_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE cascade,
	"partner_id" uuid NOT NULL REFERENCES "partners"("id") ON DELETE cascade,
	"month" varchar(7) NOT NULL,
	"positives" text DEFAULT '' NOT NULL,
	"negatives" text DEFAULT '' NOT NULL,
	"next_steps" text DEFAULT '' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "partner_month_notes_uq" ON "partner_month_notes" ("company_id","partner_id","month");
