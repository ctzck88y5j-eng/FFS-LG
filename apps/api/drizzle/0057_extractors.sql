CREATE TABLE "extractors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE cascade,
	"partner_id" uuid REFERENCES "partners"("id") ON DELETE set null,
	"name" varchar(120) NOT NULL,
	"format" varchar(30) DEFAULT 'vendas_sogrape' NOT NULL,
	"frequency" varchar(10) DEFAULT 'weekly' NOT NULL,
	"weekday" integer DEFAULT 0 NOT NULL,
	"hour" integer DEFAULT 22 NOT NULL,
	"period_days" integer DEFAULT 7 NOT NULL,
	"recipients" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_run_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extractor_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"extractor_id" uuid NOT NULL REFERENCES "extractors"("id") ON DELETE cascade,
	"company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE cascade,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"file_name" varchar(120) NOT NULL,
	"rows" integer DEFAULT 0 NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"status" varchar(20) DEFAULT 'gerado' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"sent_to" text DEFAULT '' NOT NULL,
	"automatic" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "extractor_runs_extractor_idx" ON "extractor_runs" ("extractor_id","created_at");
