CREATE TABLE "stock_count_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"count_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"product_code" varchar(60) NOT NULL,
	"description" varchar(200) NOT NULL,
	"unit" varchar(10) DEFAULT 'UN' NOT NULL,
	"location" varchar(80) DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"system_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"counted_qty" numeric(14, 4),
	"difference" numeric(14, 4),
	"unit_cost" numeric(14, 6),
	"reason" varchar(40) DEFAULT '' NOT NULL,
	"notes" varchar(200) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"number" integer NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"date" date NOT NULL,
	"description" varchar(200) DEFAULT '' NOT NULL,
	"family_id" uuid,
	"aisle" varchar(20) DEFAULT '' NOT NULL,
	"status" varchar(10) DEFAULT 'Aberto' NOT NULL,
	"loss_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"gain_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" uuid
);
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "reason" varchar(40) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_count_id_stock_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."stock_counts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_count_lines_count_idx" ON "stock_count_lines" USING btree ("count_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_counts_number_uq" ON "stock_counts" USING btree ("company_id","year","number");--> statement-breakpoint
UPDATE "stock_movements" SET "reason" = CASE "type"
  WHEN 'SALE' THEN 'Venda' WHEN 'SHIP' THEN 'Guia de transporte' WHEN 'PURCHASE' THEN 'Compra a fornecedor'
  WHEN 'PRET' THEN 'Devolução a fornecedor' WHEN 'RETURN' THEN 'Devolução de cliente' WHEN 'CANCEL' THEN 'Anulação de documento'
  WHEN 'TRANSFER' THEN 'Transferência entre armazéns' WHEN 'ADJUST' THEN 'Acerto de inventário'
  WHEN 'IN' THEN 'Entrada manual' WHEN 'OUT' THEN 'Saída manual' ELSE '' END
WHERE "reason" = '';
--> statement-breakpoint
UPDATE "stock_movements" SET "reason" = 'Stock inicial' WHERE "type" = 'ADJUST' AND "reference" = 'Importação de stock';
