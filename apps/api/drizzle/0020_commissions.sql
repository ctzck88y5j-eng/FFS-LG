CREATE TABLE "commission_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"statement_id" uuid NOT NULL,
	"source_key" varchar(60) NOT NULL,
	"kind" varchar(8) DEFAULT 'NORMAL' NOT NULL,
	"document_id" uuid,
	"receipt_id" uuid,
	"date" date NOT NULL,
	"customer_name" varchar(200) DEFAULT '' NOT NULL,
	"document_number" varchar(60) DEFAULT '' NOT NULL,
	"receipt_number" varchar(60) DEFAULT '' NOT NULL,
	"received" numeric(18, 2) DEFAULT '0' NOT NULL,
	"base" numeric(18, 2) DEFAULT '0' NOT NULL,
	"rate" numeric(8, 3) DEFAULT '0' NOT NULL,
	"days_late" integer DEFAULT 0 NOT NULL,
	"factor_pct" numeric(6, 2) DEFAULT '100' NOT NULL,
	"commission" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" varchar(200) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commission_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"basis" varchar(6) DEFAULT 'NET' NOT NULL,
	"rate" numeric(6, 3) DEFAULT '0' NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commission_statements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"salesperson_id" uuid NOT NULL,
	"employee_id" uuid,
	"plan_name" varchar(100) DEFAULT '' NOT NULL,
	"status" varchar(6) DEFAULT 'CLOSED' NOT NULL,
	"received" numeric(18, 2) DEFAULT '0' NOT NULL,
	"base" numeric(18, 2) DEFAULT '0' NOT NULL,
	"commission" numeric(18, 2) DEFAULT '0' NOT NULL,
	"target" numeric(18, 2) DEFAULT '0' NOT NULL,
	"attainment_pct" numeric(8, 2) DEFAULT '0' NOT NULL,
	"multiplier" numeric(6, 2) DEFAULT '100' NOT NULL,
	"clawback" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"payroll_run_id" uuid,
	"closed_by" uuid,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "is_salesperson" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "sales_code" varchar(20) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "commission_plan_id" uuid;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "monthly_sales_target" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "salespeople" ADD COLUMN "employee_id" uuid;--> statement-breakpoint
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_statement_id_commission_statements_id_fk" FOREIGN KEY ("statement_id") REFERENCES "public"."commission_statements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_receipt_id_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_plans" ADD CONSTRAINT "commission_plans_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_salesperson_id_salespeople_id_fk" FOREIGN KEY ("salesperson_id") REFERENCES "public"."salespeople"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_payroll_run_id_payroll_runs_id_fk" FOREIGN KEY ("payroll_run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commission_lines_stmt_idx" ON "commission_lines" USING btree ("statement_id");--> statement-breakpoint
CREATE INDEX "commission_lines_src_idx" ON "commission_lines" USING btree ("company_id","source_key");--> statement-breakpoint
CREATE UNIQUE INDEX "commission_statements_uq" ON "commission_statements" USING btree ("company_id","year","month","salesperson_id");--> statement-breakpoint
CREATE UNIQUE INDEX "salespeople_employee_uq" ON "salespeople" USING btree ("employee_id");--> statement-breakpoint
-- Vendedores existentes passam a ser colaboradores marcados como vendedores (Recursos humanos)
INSERT INTO "employees" ("company_id", "number", "name", "email", "phone", "job_title", "department", "hire_date", "is_salesperson", "sales_code", "active", "notes")
SELECT sp."company_id", left('V-' || sp."code", 20), sp."name", sp."email", sp."phone", 'Vendedor', 'Comercial', COALESCE(sp."created_at"::date, CURRENT_DATE), true, sp."code", sp."active", 'Criado a partir da lista de vendedores'
FROM "salespeople" sp
WHERE sp."employee_id" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "employees" e WHERE e."company_id" = sp."company_id" AND e."number" = left('V-' || sp."code", 20));
--> statement-breakpoint
UPDATE "salespeople" sp SET "employee_id" = e."id"
FROM "employees" e
WHERE sp."employee_id" IS NULL AND e."company_id" = sp."company_id" AND e."number" = left('V-' || sp."code", 20);
