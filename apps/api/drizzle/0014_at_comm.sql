CREATE TABLE "at_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"invoice_mode" varchar(10) DEFAULT 'MANUAL' NOT NULL,
	"transport_mode" varchar(10) DEFAULT 'MANUAL' NOT NULL,
	"monthly_day" integer DEFAULT 5 NOT NULL,
	"environment" varchar(12) DEFAULT 'SIMULATION' NOT NULL,
	"username" varchar(30) DEFAULT '' NOT NULL,
	"password_enc" text DEFAULT '' NOT NULL,
	"at_public_key" text DEFAULT '' NOT NULL,
	"client_cert_enc" text DEFAULT '' NOT NULL,
	"client_cert_pass_enc" text DEFAULT '' NOT NULL,
	"invoice_url" varchar(200) DEFAULT '' NOT NULL,
	"transport_url" varchar(200) DEFAULT '' NOT NULL,
	"invoice_since" timestamp with time zone,
	"transport_since" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "at_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" varchar(10) NOT NULL,
	"document_id" uuid,
	"reference" varchar(60) DEFAULT '' NOT NULL,
	"period" varchar(7),
	"environment" varchar(12) NOT NULL,
	"status" varchar(10) DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_try_at" timestamp with time zone DEFAULT now() NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"at_code" varchar(200),
	"file_name" varchar(120),
	"file" "bytea",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "at_settings" ADD CONSTRAINT "at_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "at_submissions" ADD CONSTRAINT "at_submissions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "at_submissions" ADD CONSTRAINT "at_submissions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "at_sub_company_idx" ON "at_submissions" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "at_sub_pending_idx" ON "at_submissions" USING btree ("status","next_try_at");--> statement-breakpoint
CREATE UNIQUE INDEX "at_sub_doc_uq" ON "at_submissions" USING btree ("document_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "at_sub_period_uq" ON "at_submissions" USING btree ("company_id","kind","period");