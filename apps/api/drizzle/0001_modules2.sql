CREATE TABLE "absences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"type" varchar(20) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_statement_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"description" varchar(300) NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"balance" numeric(18, 2),
	"matched_movement_id" uuid,
	"import_batch" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" varchar(20) NOT NULL,
	"name" varchar(200) NOT NULL,
	"tax_id" varchar(20) DEFAULT '' NOT NULL,
	"social_security_number" varchar(20) DEFAULT '' NOT NULL,
	"birth_date" date,
	"address" varchar(200) DEFAULT '' NOT NULL,
	"postal_code" varchar(20) DEFAULT '' NOT NULL,
	"city" varchar(100) DEFAULT '' NOT NULL,
	"email" varchar(200) DEFAULT '' NOT NULL,
	"phone" varchar(50) DEFAULT '' NOT NULL,
	"iban" varchar(50) DEFAULT '' NOT NULL,
	"job_title" varchar(100) DEFAULT '' NOT NULL,
	"department" varchar(100) DEFAULT '' NOT NULL,
	"contract_type" varchar(20) DEFAULT 'SEM_TERMO' NOT NULL,
	"hire_date" date NOT NULL,
	"contract_end_date" date,
	"termination_date" date,
	"base_salary" numeric(18, 2) DEFAULT '0' NOT NULL,
	"weekly_hours" numeric(5, 2) DEFAULT '40' NOT NULL,
	"meal_allowance_daily" numeric(18, 2) DEFAULT '0' NOT NULL,
	"meal_allowance_type" varchar(4) DEFAULT 'CARD' NOT NULL,
	"irs_table" varchar(10) DEFAULT 'I' NOT NULL,
	"irs_dependents" integer DEFAULT 0 NOT NULL,
	"irs_fixed_rate" numeric(5, 2),
	"social_security_rate" numeric(5, 2) DEFAULT '11' NOT NULL,
	"employer_social_security_rate" numeric(5, 2) DEFAULT '23.75' NOT NULL,
	"subsidy_mode" varchar(10) DEFAULT 'FULL' NOT NULL,
	"vacation_days" integer DEFAULT 22 NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"meal_exempt_cash" numeric(18, 2) DEFAULT '0' NOT NULL,
	"meal_exempt_card" numeric(18, 2) DEFAULT '0' NOT NULL,
	"holiday_subsidy_month" integer DEFAULT 6 NOT NULL,
	"christmas_subsidy_month" integer DEFAULT 11 NOT NULL,
	"extra_holidays" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "irs_brackets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"table" varchar(10) NOT NULL,
	"up_to" numeric(18, 2),
	"rate" numeric(6, 3) NOT NULL,
	"deduction" numeric(18, 2) DEFAULT '0' NOT NULL,
	"dependent_deduction" numeric(18, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"status" varchar(6) DEFAULT 'DRAFT' NOT NULL,
	"payment_date" date,
	"account_id" uuid,
	"gross_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"irs_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"ss_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"employer_ss_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payslips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"employee_name" varchar(200) NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"adjustments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"worked_days" integer DEFAULT 0 NOT NULL,
	"gross_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"irs_base" numeric(18, 2) DEFAULT '0' NOT NULL,
	"ss_base" numeric(18, 2) DEFAULT '0' NOT NULL,
	"irs" numeric(18, 2) DEFAULT '0' NOT NULL,
	"ss" numeric(18, 2) DEFAULT '0' NOT NULL,
	"other_deductions" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net" numeric(18, 2) DEFAULT '0' NOT NULL,
	"employer_ss" numeric(18, 2) DEFAULT '0' NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"document_type" varchar(3) NOT NULL,
	"year" integer NOT NULL,
	"number" integer NOT NULL,
	"full_number" varchar(60) NOT NULL,
	"supplier_reference" varchar(60) DEFAULT '' NOT NULL,
	"status" varchar(1) DEFAULT 'N' NOT NULL,
	"date" date NOT NULL,
	"due_date" date,
	"expected_date" date,
	"supplier_id" uuid NOT NULL,
	"supplier_name" varchar(200) NOT NULL,
	"supplier_tax_id" varchar(20) DEFAULT '' NOT NULL,
	"warehouse_id" uuid,
	"origin_id" uuid,
	"net_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tax_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"gross_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"discount_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"open_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"cancel_reason" varchar(200),
	"cancelled_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"line_number" integer NOT NULL,
	"product_id" uuid,
	"product_code" varchar(60) NOT NULL,
	"description" varchar(200) NOT NULL,
	"quantity" numeric(18, 4) DEFAULT '0' NOT NULL,
	"received_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"unit" varchar(10) DEFAULT 'UN' NOT NULL,
	"unit_cost" numeric(18, 6) DEFAULT '0' NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"net_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tax_percentage" numeric(5, 2) DEFAULT '0' NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"origin_line_id" uuid
);
--> statement-breakpoint
CREATE TABLE "supplier_payment_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"number" integer NOT NULL,
	"full_number" varchar(60) NOT NULL,
	"status" varchar(1) DEFAULT 'N' NOT NULL,
	"date" date NOT NULL,
	"supplier_id" uuid NOT NULL,
	"supplier_name" varchar(200) NOT NULL,
	"payment_method" varchar(2) DEFAULT 'TB' NOT NULL,
	"account_id" uuid,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"cancel_reason" varchar(200),
	"cancelled_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"supplier_code" varchar(60) DEFAULT '' NOT NULL,
	"last_price" numeric(18, 6) DEFAULT '0' NOT NULL,
	"last_date" date
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" varchar(200) NOT NULL,
	"tax_id" varchar(20) DEFAULT '' NOT NULL,
	"country" varchar(2) DEFAULT 'PT' NOT NULL,
	"address" varchar(200) DEFAULT '' NOT NULL,
	"postal_code" varchar(20) DEFAULT '' NOT NULL,
	"city" varchar(100) DEFAULT '' NOT NULL,
	"email" varchar(200) DEFAULT '' NOT NULL,
	"phone" varchar(50) DEFAULT '' NOT NULL,
	"iban" varchar(50) DEFAULT '' NOT NULL,
	"payment_terms_days" integer DEFAULT 30 NOT NULL,
	"lead_time_days" integer DEFAULT 7 NOT NULL,
	"brand_id" uuid,
	"contacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "treasury_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(200) NOT NULL,
	"type" varchar(4) DEFAULT 'BANK' NOT NULL,
	"iban" varchar(50) DEFAULT '' NOT NULL,
	"swift" varchar(20) DEFAULT '' NOT NULL,
	"opening_balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"opening_date" date,
	"is_default" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "treasury_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"date" date NOT NULL,
	"description" varchar(200) NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"category" varchar(60) DEFAULT '' NOT NULL,
	"payment_method" varchar(2),
	"origin_type" varchar(20) DEFAULT 'MANUAL' NOT NULL,
	"origin_id" uuid,
	"reference" varchar(100) DEFAULT '' NOT NULL,
	"transfer_id" uuid,
	"reconciled" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documents" ALTER COLUMN "customer_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "ship_from" jsonb;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "ship_to" jsonb;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "movement_start_time" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "movement_end_time" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "vehicle_plate" varchar(20) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "at_doc_code_id" varchar(200);--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "delivery_status" varchar(12);--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "delivery_notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "to_warehouse_id" uuid;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_account_id_treasury_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."treasury_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_matched_movement_id_treasury_movements_id_fk" FOREIGN KEY ("matched_movement_id") REFERENCES "public"."treasury_movements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_settings" ADD CONSTRAINT "hr_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "irs_brackets" ADD CONSTRAINT "irs_brackets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_account_id_treasury_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."treasury_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD CONSTRAINT "purchase_documents_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_document_id_purchase_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."purchase_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_lines" ADD CONSTRAINT "supplier_payment_lines_payment_id_supplier_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."supplier_payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment_lines" ADD CONSTRAINT "supplier_payment_lines_document_id_purchase_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."purchase_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_accounts" ADD CONSTRAINT "treasury_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_account_id_treasury_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."treasury_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "absences_emp_idx" ON "absences" USING btree ("employee_id","start_date");--> statement-breakpoint
CREATE INDEX "bank_lines_account_idx" ON "bank_statement_lines" USING btree ("account_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_number_uq" ON "employees" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "irs_brackets_idx" ON "irs_brackets" USING btree ("company_id","year","table");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_uq" ON "payroll_runs" USING btree ("company_id","year","month");--> statement-breakpoint
CREATE UNIQUE INDEX "payslips_uq" ON "payslips" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_docs_number_uq" ON "purchase_documents" USING btree ("company_id","document_type","year","number");--> statement-breakpoint
CREATE INDEX "purchase_docs_supplier_idx" ON "purchase_documents" USING btree ("company_id","supplier_id");--> statement-breakpoint
CREATE INDEX "purchase_docs_date_idx" ON "purchase_documents" USING btree ("company_id","date");--> statement-breakpoint
CREATE INDEX "purchase_lines_doc_idx" ON "purchase_lines" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payments_uq" ON "supplier_payments" USING btree ("company_id","year","number");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_products_uq" ON "supplier_products" USING btree ("supplier_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_code_uq" ON "suppliers" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "suppliers_taxid_idx" ON "suppliers" USING btree ("company_id","tax_id");--> statement-breakpoint
CREATE UNIQUE INDEX "treasury_accounts_uq" ON "treasury_accounts" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "treasury_mov_account_idx" ON "treasury_movements" USING btree ("account_id","date");--> statement-breakpoint
CREATE INDEX "treasury_mov_origin_idx" ON "treasury_movements" USING btree ("origin_type","origin_id");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_to_warehouse_id_warehouses_id_fk" FOREIGN KEY ("to_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;