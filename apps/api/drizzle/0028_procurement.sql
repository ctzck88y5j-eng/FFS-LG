CREATE TABLE "purchase_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"reference" varchar(60) DEFAULT '' NOT NULL,
	"title" varchar(200) NOT NULL,
	"kind" varchar(10) DEFAULT 'AGREEMENT' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"payment_terms_days" integer,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"min_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"rappel_tiers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"family_id" uuid,
	"brand_id" uuid,
	"rebate_received" numeric(18, 2) DEFAULT '0' NOT NULL,
	"auto_renew" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" varchar(5) DEFAULT 'NC' NOT NULL,
	"year" integer NOT NULL,
	"number" integer NOT NULL,
	"date" date NOT NULL,
	"supplier_id" uuid NOT NULL,
	"document_id" uuid,
	"line_id" uuid,
	"product_id" uuid,
	"issue_id" uuid,
	"reason" varchar(40) DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"quantity" numeric(18, 4) DEFAULT '0' NOT NULL,
	"value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" varchar(10) DEFAULT 'OPEN' NOT NULL,
	"resolution_type" varchar(10) DEFAULT '' NOT NULL,
	"resolution" text DEFAULT '' NOT NULL,
	"credit_document_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_rfq_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"rfq_id" uuid NOT NULL,
	"line_number" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"description" varchar(200) NOT NULL,
	"quantity" numeric(18, 4) DEFAULT '0' NOT NULL,
	"unit" varchar(10) DEFAULT 'UN' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_rfq_quote_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"rfq_line_id" uuid NOT NULL,
	"unit_cost" numeric(18, 6) DEFAULT '0' NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"available" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_rfq_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"rfq_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"status" varchar(10) DEFAULT 'INVITED' NOT NULL,
	"received_date" date,
	"lead_time_days" integer,
	"payment_terms_days" integer,
	"valid_until" date,
	"shipping_cost" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_rfqs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"number" integer NOT NULL,
	"title" varchar(200) NOT NULL,
	"date" date NOT NULL,
	"deadline" date,
	"status" varchar(10) DEFAULT 'OPEN' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"awarded_supplier_id" uuid,
	"order_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"policies" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"automations" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"types" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"approval_limits" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"date" date NOT NULL,
	"quality" integer NOT NULL,
	"service" integer NOT NULL,
	"price" integer NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "purchase_docs_number_uq";--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "subtype" varchar(3) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "approval_status" varchar(1) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "approval_note" varchar(200) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "stage" varchar(10) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "stage_date" date;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "tracking" varchar(100) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "checked_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_documents" ADD COLUMN "check_note" varchar(200) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD COLUMN "list_price" numeric(18, 6) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD COLUMN "discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD COLUMN "min_qty" numeric(18, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD COLUMN "pack_qty" numeric(18, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD COLUMN "lead_time_days" integer;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD COLUMN "valid_from" date;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD COLUMN "valid_to" date;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD COLUMN "preferred" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "conditions" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_contracts" ADD CONSTRAINT "purchase_contracts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_contracts" ADD CONSTRAINT "purchase_contracts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_contracts" ADD CONSTRAINT "purchase_contracts_family_id_product_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."product_families"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_contracts" ADD CONSTRAINT "purchase_contracts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_issues" ADD CONSTRAINT "purchase_issues_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_issues" ADD CONSTRAINT "purchase_issues_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_issues" ADD CONSTRAINT "purchase_issues_document_id_purchase_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."purchase_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_issues" ADD CONSTRAINT "purchase_issues_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_issues" ADD CONSTRAINT "purchase_issues_credit_document_id_purchase_documents_id_fk" FOREIGN KEY ("credit_document_id") REFERENCES "public"."purchase_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_lines" ADD CONSTRAINT "purchase_rfq_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_lines" ADD CONSTRAINT "purchase_rfq_lines_rfq_id_purchase_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."purchase_rfqs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_lines" ADD CONSTRAINT "purchase_rfq_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_quote_lines" ADD CONSTRAINT "purchase_rfq_quote_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_quote_lines" ADD CONSTRAINT "purchase_rfq_quote_lines_quote_id_purchase_rfq_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."purchase_rfq_quotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_quote_lines" ADD CONSTRAINT "purchase_rfq_quote_lines_rfq_line_id_purchase_rfq_lines_id_fk" FOREIGN KEY ("rfq_line_id") REFERENCES "public"."purchase_rfq_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_quotes" ADD CONSTRAINT "purchase_rfq_quotes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_quotes" ADD CONSTRAINT "purchase_rfq_quotes_rfq_id_purchase_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."purchase_rfqs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfq_quotes" ADD CONSTRAINT "purchase_rfq_quotes_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfqs" ADD CONSTRAINT "purchase_rfqs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfqs" ADD CONSTRAINT "purchase_rfqs_awarded_supplier_id_suppliers_id_fk" FOREIGN KEY ("awarded_supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_rfqs" ADD CONSTRAINT "purchase_rfqs_order_id_purchase_documents_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_settings" ADD CONSTRAINT "purchase_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_evaluations" ADD CONSTRAINT "supplier_evaluations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_evaluations" ADD CONSTRAINT "supplier_evaluations_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_contracts_supplier_idx" ON "purchase_contracts" USING btree ("company_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_issues_uq" ON "purchase_issues" USING btree ("company_id","kind","year","number");--> statement-breakpoint
CREATE INDEX "purchase_issues_supplier_idx" ON "purchase_issues" USING btree ("company_id","supplier_id");--> statement-breakpoint
CREATE INDEX "purchase_rfq_lines_idx" ON "purchase_rfq_lines" USING btree ("rfq_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_rfq_quote_lines_uq" ON "purchase_rfq_quote_lines" USING btree ("quote_id","rfq_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_rfq_quotes_uq" ON "purchase_rfq_quotes" USING btree ("rfq_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_rfqs_uq" ON "purchase_rfqs" USING btree ("company_id","year","number");--> statement-breakpoint
CREATE INDEX "supplier_evaluations_idx" ON "supplier_evaluations" USING btree ("company_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_docs_number_uq" ON "purchase_documents" USING btree ("company_id","document_type","subtype","year","number");--> statement-breakpoint
UPDATE "purchase_documents" SET "stage" = 'SENT', "stage_date" = "date" WHERE "document_type" = 'ECF';
--> statement-breakpoint
INSERT INTO "purchase_issues" ("company_id", "kind", "year", "number", "date", "supplier_id", "document_id", "line_id", "product_id", "reason", "description", "quantity", "value", "status", "created_by")
SELECT d.company_id, 'NC', extract(year from d.date)::int,
  row_number() over (partition by d.company_id, extract(year from d.date) order by d.date, d.number, l.line_number),
  d.date, d.supplier_id, d.id, l.id, l.product_id, l.difference_reason,
  trim(both ' ' from concat(l.description, ' — documento ', round(l.document_quantity, 2), ', recebido ', round(l.quantity, 2), '. ', l.difference_note)),
  abs(l.document_quantity - l.quantity), round(abs(l.document_quantity - l.quantity) * l.unit_cost * (100 - l.discount_pct) / 100, 2),
  'RESOLVED', d.created_by
FROM "purchase_lines" l JOIN "purchase_documents" d ON d.id = l.document_id
WHERE d.document_type IN ('VGR', 'VFT') AND d.status <> 'A' AND l.difference_reason <> '' AND l.document_quantity IS NOT NULL;
