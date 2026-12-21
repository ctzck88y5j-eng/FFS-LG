CREATE TABLE "wms_bin_stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"bin_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_id" uuid,
	"quantity" numeric(18, 4) DEFAULT '0' NOT NULL,
	"received_at" date NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_bins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"zone_id" uuid,
	"code" varchar(30) NOT NULL,
	"aisle" varchar(20) DEFAULT '' NOT NULL,
	"rack" varchar(20) DEFAULT '' NOT NULL,
	"level" varchar(20) DEFAULT '' NOT NULL,
	"position" varchar(20) DEFAULT '' NOT NULL,
	"type" varchar(10) DEFAULT 'PALETE' NOT NULL,
	"capacity_l" numeric(12, 2) DEFAULT '0' NOT NULL,
	"max_weight_kg" numeric(12, 2) DEFAULT '0' NOT NULL,
	"max_pallets" integer DEFAULT 0 NOT NULL,
	"pick_seq" integer DEFAULT 0 NOT NULL,
	"x" integer DEFAULT 0 NOT NULL,
	"y" integer DEFAULT 0 NOT NULL,
	"blocked" boolean DEFAULT false NOT NULL,
	"block_reason" varchar(120) DEFAULT '' NOT NULL,
	"fixed_product_id" uuid,
	"min_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"max_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_docks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(100) NOT NULL,
	"type" varchar(5) DEFAULT 'MISTO' NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_equipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(120) NOT NULL,
	"type" varchar(14) DEFAULT 'EMPILHADOR' NOT NULL,
	"warehouse_id" uuid,
	"operator_id" uuid,
	"status" varchar(10) DEFAULT 'DISPONIVEL' NOT NULL,
	"serial" varchar(60) DEFAULT '' NOT NULL,
	"hours" numeric(12, 1) DEFAULT '0' NOT NULL,
	"maintenance_every_days" integer DEFAULT 180 NOT NULL,
	"last_maintenance" date,
	"next_maintenance" date,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"code" varchar(40) NOT NULL,
	"harvest" varchar(10) DEFAULT '' NOT NULL,
	"production_date" date,
	"expiry_date" date,
	"supplier_id" uuid,
	"receipt_id" uuid,
	"status" varchar(10) DEFAULT 'LIBERADO' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_maintenance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"date" date NOT NULL,
	"kind" varchar(10) DEFAULT 'PREVENTIVA' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"cost" numeric(18, 2) DEFAULT '0' NOT NULL,
	"supplier" varchar(120) DEFAULT '' NOT NULL,
	"done" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"product_id" uuid NOT NULL,
	"lot_id" uuid,
	"from_bin_id" uuid,
	"to_bin_id" uuid,
	"quantity" numeric(18, 4) DEFAULT '0' NOT NULL,
	"reference" varchar(120) DEFAULT '' NOT NULL,
	"document_id" uuid,
	"stock_movement_id" uuid,
	"task_id" uuid,
	"operator_id" uuid,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_operators" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(120) NOT NULL,
	"employee_id" uuid,
	"user_id" uuid,
	"role" varchar(14) DEFAULT 'OPERADOR' NOT NULL,
	"shift" varchar(10) DEFAULT 'MANHA' NOT NULL,
	"skills" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warehouse_id" uuid,
	"cost_per_hour" numeric(10, 2) DEFAULT '0' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(30) NOT NULL,
	"picking_id" uuid,
	"document_id" uuid,
	"customer_id" uuid,
	"type" varchar(6) DEFAULT 'CAIXA' NOT NULL,
	"pallet_id" uuid,
	"contents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expected_weight_kg" numeric(12, 3) DEFAULT '0' NOT NULL,
	"weight_kg" numeric(12, 3),
	"length_cm" numeric(10, 1) DEFAULT '0' NOT NULL,
	"width_cm" numeric(10, 1) DEFAULT '0' NOT NULL,
	"height_cm" numeric(10, 1) DEFAULT '0' NOT NULL,
	"shipment_id" uuid,
	"loaded" boolean DEFAULT false NOT NULL,
	"label_printed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"order_line_id" uuid,
	"expected_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"received_qty" numeric(18, 4),
	"damaged_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"lot_code" varchar(40) DEFAULT '' NOT NULL,
	"harvest" varchar(10) DEFAULT '' NOT NULL,
	"expiry_date" date,
	"lot_id" uuid,
	"qc_status" varchar(10) DEFAULT '' NOT NULL,
	"qc_note" varchar(200) DEFAULT '' NOT NULL,
	"putaway_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"cross_dock_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"labels" integer DEFAULT 0 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"supplier_id" uuid,
	"order_id" uuid,
	"entry_id" uuid,
	"asn_ref" varchar(60) DEFAULT '' NOT NULL,
	"carrier" varchar(120) DEFAULT '' NOT NULL,
	"plate" varchar(20) DEFAULT '' NOT NULL,
	"expected_date" date,
	"scheduled_at" timestamp with time zone,
	"dock_id" uuid,
	"status" varchar(10) DEFAULT 'PREVISTA' NOT NULL,
	"pallets" integer DEFAULT 0 NOT NULL,
	"arrived_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"qc_notes" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"customer_id" uuid,
	"supplier_id" uuid,
	"document_id" uuid,
	"date" date NOT NULL,
	"status" varchar(10) DEFAULT 'ABERTA' NOT NULL,
	"reason" varchar(120) DEFAULT '' NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "wms_serials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"serial" varchar(60) NOT NULL,
	"lot_id" uuid,
	"status" varchar(10) DEFAULT 'STOCK' NOT NULL,
	"receipt_id" uuid,
	"document_id" uuid,
	"notes" varchar(200) DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"picking" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"putaway" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"automations" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"shifts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"costs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"integrations" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"initialized" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_shipments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"date" date NOT NULL,
	"dock_id" uuid,
	"vehicle_id" uuid,
	"carrier_id" uuid,
	"route_id" uuid,
	"destination" varchar(120) DEFAULT '' NOT NULL,
	"status" varchar(10) DEFAULT 'PLANEADA' NOT NULL,
	"document_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"loaded_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"departed_at" timestamp with time zone,
	"checked_by" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"warehouse_id" uuid,
	"kind" varchar(12) NOT NULL,
	"status" varchar(10) DEFAULT 'PENDENTE' NOT NULL,
	"priority" integer DEFAULT 2 NOT NULL,
	"title" varchar(200) NOT NULL,
	"operator_id" uuid,
	"ref_type" varchar(12) DEFAULT '' NOT NULL,
	"ref_id" uuid,
	"product_id" uuid,
	"lot_id" uuid,
	"from_bin_id" uuid,
	"to_bin_id" uuid,
	"quantity" numeric(18, 4) DEFAULT '0' NOT NULL,
	"lines" integer DEFAULT 1 NOT NULL,
	"due_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"from_warehouse_id" uuid NOT NULL,
	"to_warehouse_id" uuid NOT NULL,
	"status" varchar(10) DEFAULT 'PREPARACAO' NOT NULL,
	"expected_date" date,
	"vehicle_id" uuid,
	"shipped_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_yard_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"kind" varchar(8) DEFAULT 'DESCARGA' NOT NULL,
	"plate" varchar(20) DEFAULT '' NOT NULL,
	"trailer" varchar(30) DEFAULT '' NOT NULL,
	"container" varchar(30) DEFAULT '' NOT NULL,
	"carrier" varchar(120) DEFAULT '' NOT NULL,
	"driver" varchar(120) DEFAULT '' NOT NULL,
	"phone" varchar(30) DEFAULT '' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"duration_min" integer DEFAULT 60 NOT NULL,
	"dock_id" uuid,
	"receipt_id" uuid,
	"shipment_id" uuid,
	"status" varchar(8) DEFAULT 'AGENDADA' NOT NULL,
	"arrived_at" timestamp with time zone,
	"docked_at" timestamp with time zone,
	"left_at" timestamp with time zone,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wms_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(100) NOT NULL,
	"type" varchar(12) DEFAULT 'RESERVA' NOT NULL,
	"abc" varchar(1) DEFAULT '' NOT NULL,
	"temperature" varchar(20) DEFAULT '' NOT NULL,
	"color" varchar(9) DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "picking_lists" ADD COLUMN "strategy" varchar(10) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "picking_lists" ADD COLUMN "wave_code" varchar(30) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "picking_lists" ADD COLUMN "zone_id" uuid;--> statement-breakpoint
ALTER TABLE "picking_lists" ADD COLUMN "operator_id" uuid;--> statement-breakpoint
ALTER TABLE "picking_lists" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "picking_lists" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "picking_lists" ADD COLUMN "packed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "max_stock" numeric(18, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "safety_stock" numeric(18, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "length_cm" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "width_cm" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "height_cm" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "units_per_pallet" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "lot_control" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "serial_control" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "expiry_control" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "shelf_life_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "rotation" varchar(4) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD COLUMN "kind" varchar(10) DEFAULT 'GERAL' NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD COLUMN "blind" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "wms_done" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "wms_bin_stock" ADD CONSTRAINT "wms_bin_stock_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_bin_stock" ADD CONSTRAINT "wms_bin_stock_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_bin_stock" ADD CONSTRAINT "wms_bin_stock_bin_id_wms_bins_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."wms_bins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_bin_stock" ADD CONSTRAINT "wms_bin_stock_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_bin_stock" ADD CONSTRAINT "wms_bin_stock_lot_id_wms_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."wms_lots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_bins" ADD CONSTRAINT "wms_bins_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_bins" ADD CONSTRAINT "wms_bins_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_bins" ADD CONSTRAINT "wms_bins_zone_id_wms_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."wms_zones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_bins" ADD CONSTRAINT "wms_bins_fixed_product_id_products_id_fk" FOREIGN KEY ("fixed_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_docks" ADD CONSTRAINT "wms_docks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_docks" ADD CONSTRAINT "wms_docks_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_equipment" ADD CONSTRAINT "wms_equipment_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_lots" ADD CONSTRAINT "wms_lots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_lots" ADD CONSTRAINT "wms_lots_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_maintenance" ADD CONSTRAINT "wms_maintenance_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_maintenance" ADD CONSTRAINT "wms_maintenance_equipment_id_wms_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."wms_equipment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_moves" ADD CONSTRAINT "wms_moves_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_operators" ADD CONSTRAINT "wms_operators_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_packages" ADD CONSTRAINT "wms_packages_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_receipt_lines" ADD CONSTRAINT "wms_receipt_lines_receipt_id_wms_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."wms_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_receipt_lines" ADD CONSTRAINT "wms_receipt_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_receipts" ADD CONSTRAINT "wms_receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_receipts" ADD CONSTRAINT "wms_receipts_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_returns" ADD CONSTRAINT "wms_returns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_serials" ADD CONSTRAINT "wms_serials_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_serials" ADD CONSTRAINT "wms_serials_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_serials" ADD CONSTRAINT "wms_serials_lot_id_wms_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."wms_lots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_settings" ADD CONSTRAINT "wms_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_shipments" ADD CONSTRAINT "wms_shipments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_tasks" ADD CONSTRAINT "wms_tasks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_transfers" ADD CONSTRAINT "wms_transfers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_yard_visits" ADD CONSTRAINT "wms_yard_visits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_zones" ADD CONSTRAINT "wms_zones_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wms_zones" ADD CONSTRAINT "wms_zones_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wms_bin_stock_prod_idx" ON "wms_bin_stock" USING btree ("company_id","product_id","warehouse_id");--> statement-breakpoint
CREATE INDEX "wms_bin_stock_bin_idx" ON "wms_bin_stock" USING btree ("bin_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_bins_uq" ON "wms_bins" USING btree ("warehouse_id","code");--> statement-breakpoint
CREATE INDEX "wms_bins_zone_idx" ON "wms_bins" USING btree ("zone_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_docks_uq" ON "wms_docks" USING btree ("warehouse_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_equipment_uq" ON "wms_equipment" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_lots_uq" ON "wms_lots" USING btree ("company_id","product_id","code");--> statement-breakpoint
CREATE INDEX "wms_lots_expiry_idx" ON "wms_lots" USING btree ("company_id","expiry_date");--> statement-breakpoint
CREATE INDEX "wms_maint_idx" ON "wms_maintenance" USING btree ("equipment_id");--> statement-breakpoint
CREATE INDEX "wms_moves_idx" ON "wms_moves" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "wms_moves_lot_idx" ON "wms_moves" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "wms_moves_prod_idx" ON "wms_moves" USING btree ("company_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_operators_uq" ON "wms_operators" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_packages_uq" ON "wms_packages" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "wms_packages_doc_idx" ON "wms_packages" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "wms_receipt_lines_idx" ON "wms_receipt_lines" USING btree ("receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_receipts_uq" ON "wms_receipts" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "wms_receipts_status_idx" ON "wms_receipts" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_returns_uq" ON "wms_returns" USING btree ("company_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_serials_uq" ON "wms_serials" USING btree ("company_id","product_id","serial");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_shipments_uq" ON "wms_shipments" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "wms_tasks_idx" ON "wms_tasks" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "wms_tasks_ref_idx" ON "wms_tasks" USING btree ("ref_type","ref_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_transfers_uq" ON "wms_transfers" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "wms_yard_idx" ON "wms_yard_visits" USING btree ("company_id","scheduled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "wms_zones_uq" ON "wms_zones" USING btree ("warehouse_id","code");--> statement-breakpoint
CREATE INDEX "stock_mov_wms_idx" ON "stock_movements" USING btree ("company_id") WHERE not "stock_movements"."wms_done";