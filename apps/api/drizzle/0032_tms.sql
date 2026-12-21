CREATE TABLE "tms_carrier_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"carrier_id" uuid NOT NULL,
	"reference" varchar(60) NOT NULL,
	"date" date NOT NULL,
	"period_from" date,
	"period_to" date,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"expected" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" varchar(10) DEFAULT 'PENDENTE' NOT NULL,
	"order_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trip_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"paid_at" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_driver_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"trip_id" uuid,
	"notes" varchar(300) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_drivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(120) NOT NULL,
	"employee_id" uuid,
	"user_id" uuid,
	"phone" varchar(30) DEFAULT '' NOT NULL,
	"license_number" varchar(30) DEFAULT '' NOT NULL,
	"license_categories" varchar(30) DEFAULT 'B' NOT NULL,
	"license_expiry" date,
	"card_expiry" date,
	"cqm_expiry" date,
	"medical_expiry" date,
	"adr_expiry" date,
	"status" varchar(10) DEFAULT 'DISPONIVEL' NOT NULL,
	"shift_start" varchar(5) DEFAULT '08:00' NOT NULL,
	"shift_end" varchar(5) DEFAULT '17:00' NOT NULL,
	"cost_per_hour" numeric(8, 2) DEFAULT '0' NOT NULL,
	"vehicle_id" uuid,
	"trainings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"trip_id" uuid,
	"order_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" varchar(14) NOT NULL,
	"lat" numeric(9, 6),
	"lng" numeric(9, 6),
	"speed_kmh" integer,
	"notes" varchar(500) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" varchar(14) DEFAULT 'ENTREGA' NOT NULL,
	"status" varchar(10) DEFAULT 'PENDENTE' NOT NULL,
	"customer_id" uuid,
	"supplier_id" uuid,
	"document_id" uuid,
	"purchase_id" uuid,
	"warehouse_id" uuid,
	"to_warehouse_id" uuid,
	"reference" varchar(60) DEFAULT '' NOT NULL,
	"origin_name" varchar(200) DEFAULT '' NOT NULL,
	"origin_address" varchar(200) DEFAULT '' NOT NULL,
	"origin_postal_code" varchar(20) DEFAULT '' NOT NULL,
	"origin_city" varchar(100) DEFAULT '' NOT NULL,
	"dest_name" varchar(200) DEFAULT '' NOT NULL,
	"dest_address" varchar(200) DEFAULT '' NOT NULL,
	"dest_postal_code" varchar(20) DEFAULT '' NOT NULL,
	"dest_city" varchar(100) DEFAULT '' NOT NULL,
	"contact" varchar(120) DEFAULT '' NOT NULL,
	"phone" varchar(30) DEFAULT '' NOT NULL,
	"date" date NOT NULL,
	"window_start" varchar(5) DEFAULT '' NOT NULL,
	"window_end" varchar(5) DEFAULT '' NOT NULL,
	"priority" integer DEFAULT 3 NOT NULL,
	"weight_kg" numeric(12, 2) DEFAULT '0' NOT NULL,
	"volume_m3" numeric(10, 3) DEFAULT '0' NOT NULL,
	"pallets" integer DEFAULT 0 NOT NULL,
	"packages" integer DEFAULT 0 NOT NULL,
	"value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"zone_id" uuid,
	"trip_id" uuid,
	"seq" integer DEFAULT 0 NOT NULL,
	"eta" timestamp with time zone,
	"leg_km" numeric(10, 1) DEFAULT '0' NOT NULL,
	"arrived_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"received_by" varchar(120) DEFAULT '' NOT NULL,
	"signature" text,
	"photo" text,
	"pod_lat" numeric(9, 6),
	"pod_lng" numeric(9, 6),
	"delivered_qty_pct" integer,
	"incident" varchar(10) DEFAULT '' NOT NULL,
	"incident_notes" text DEFAULT '' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"return_pallets" integer DEFAULT 0 NOT NULL,
	"return_packages" integer DEFAULT 0 NOT NULL,
	"parent_id" uuid,
	"carrier_id" uuid,
	"tracking_number" varchar(60) DEFAULT '' NOT NULL,
	"carrier_cost" numeric(18, 2) DEFAULT '0' NOT NULL,
	"price" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"date" date NOT NULL,
	"status" varchar(10) DEFAULT 'ABERTO' NOT NULL,
	"description" varchar(300) DEFAULT '' NOT NULL,
	"order_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"weight_kg" numeric(12, 2) DEFAULT '0' NOT NULL,
	"pallets" integer DEFAULT 0 NOT NULL,
	"origin" varchar(200) DEFAULT '' NOT NULL,
	"destination" varchar(200) DEFAULT '' NOT NULL,
	"needed_by" date,
	"responses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"chosen_carrier_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"calendar" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"automations" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"costs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_tariffs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"carrier_id" uuid,
	"name" varchar(100) NOT NULL,
	"zone_id" uuid,
	"basis" varchar(8) DEFAULT 'KG' NOT NULL,
	"min_qty" numeric(12, 2) DEFAULT '0' NOT NULL,
	"max_qty" numeric(12, 2) DEFAULT '0' NOT NULL,
	"price" numeric(12, 4) DEFAULT '0' NOT NULL,
	"fixed" numeric(18, 2) DEFAULT '0' NOT NULL,
	"min_charge" numeric(18, 2) DEFAULT '0' NOT NULL,
	"fuel_pct" numeric(6, 2) DEFAULT '0' NOT NULL,
	"transit_days" integer DEFAULT 1 NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"contract_ref" varchar(60) DEFAULT '' NOT NULL,
	"sla_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"payment_days" integer DEFAULT 30 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_trips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"date" date NOT NULL,
	"status" varchar(10) DEFAULT 'PLANEADA' NOT NULL,
	"vehicle_id" uuid,
	"driver_id" uuid,
	"carrier_id" uuid,
	"warehouse_id" uuid,
	"zone_id" uuid,
	"origin" varchar(300) DEFAULT '' NOT NULL,
	"origin_postal_code" varchar(20) DEFAULT '' NOT NULL,
	"origin_city" varchar(100) DEFAULT '' NOT NULL,
	"planned_start" timestamp with time zone,
	"planned_end" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"planned_km" numeric(10, 1) DEFAULT '0' NOT NULL,
	"empty_km" numeric(10, 1) DEFAULT '0' NOT NULL,
	"start_odometer" integer,
	"end_odometer" integer,
	"weight_kg" numeric(12, 2) DEFAULT '0' NOT NULL,
	"volume_m3" numeric(10, 2) DEFAULT '0' NOT NULL,
	"pallets" integer DEFAULT 0 NOT NULL,
	"fuel_l" numeric(10, 2) DEFAULT '0' NOT NULL,
	"fuel_cost" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tolls" numeric(18, 2) DEFAULT '0' NOT NULL,
	"other_costs" numeric(18, 2) DEFAULT '0' NOT NULL,
	"carrier_cost" numeric(18, 2) DEFAULT '0' NOT NULL,
	"co2_kg" numeric(10, 2) DEFAULT '0' NOT NULL,
	"delivery_route_id" uuid,
	"last_lat" numeric(9, 6),
	"last_lng" numeric(9, 6),
	"last_position_at" timestamp with time zone,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_vehicle_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"date" date NOT NULL,
	"kind" varchar(16) NOT NULL,
	"odometer" integer,
	"liters" numeric(10, 2) DEFAULT '0' NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"trip_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_vehicles" (
	"vehicle_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"type" varchar(12) DEFAULT 'CARRINHA' NOT NULL,
	"fuel" varchar(10) DEFAULT 'GASOLEO' NOT NULL,
	"consumption" numeric(6, 2) DEFAULT '0' NOT NULL,
	"pallets" integer DEFAULT 0 NOT NULL,
	"odometer" integer DEFAULT 0 NOT NULL,
	"status" varchar(10) DEFAULT 'DISPONIVEL' NOT NULL,
	"cost_per_km" numeric(8, 3) DEFAULT '0' NOT NULL,
	"insurance_expiry" date,
	"inspection_expiry" date,
	"tax_expiry" date,
	"tachograph_expiry" date,
	"license_expiry" date,
	"next_service_km" integer,
	"next_service_date" date,
	"service_every_km" integer DEFAULT 30000 NOT NULL,
	"tyres" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(100) NOT NULL,
	"postal_ranges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"weekdays" jsonb DEFAULT '[1,2,3,4,5]'::jsonb NOT NULL,
	"cutoff" varchar(5) DEFAULT '16:00' NOT NULL,
	"lead_days" integer DEFAULT 1 NOT NULL,
	"color" varchar(9) DEFAULT '#a9b58a' NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tms_carrier_invoices" ADD CONSTRAINT "tms_carrier_invoices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_carrier_invoices" ADD CONSTRAINT "tms_carrier_invoices_carrier_id_carriers_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."carriers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_driver_logs" ADD CONSTRAINT "tms_driver_logs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_driver_logs" ADD CONSTRAINT "tms_driver_logs_driver_id_tms_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."tms_drivers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_drivers" ADD CONSTRAINT "tms_drivers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_drivers" ADD CONSTRAINT "tms_drivers_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_drivers" ADD CONSTRAINT "tms_drivers_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_events" ADD CONSTRAINT "tms_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_events" ADD CONSTRAINT "tms_events_trip_id_tms_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."tms_trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_events" ADD CONSTRAINT "tms_events_order_id_tms_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."tms_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_purchase_id_purchase_documents_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchase_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_to_warehouse_id_warehouses_id_fk" FOREIGN KEY ("to_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_zone_id_tms_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."tms_zones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_trip_id_tms_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."tms_trips"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_orders" ADD CONSTRAINT "tms_orders_carrier_id_carriers_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."carriers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_quotes" ADD CONSTRAINT "tms_quotes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_quotes" ADD CONSTRAINT "tms_quotes_chosen_carrier_id_carriers_id_fk" FOREIGN KEY ("chosen_carrier_id") REFERENCES "public"."carriers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_settings" ADD CONSTRAINT "tms_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_tariffs" ADD CONSTRAINT "tms_tariffs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_tariffs" ADD CONSTRAINT "tms_tariffs_carrier_id_carriers_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."carriers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_tariffs" ADD CONSTRAINT "tms_tariffs_zone_id_tms_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."tms_zones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_trips" ADD CONSTRAINT "tms_trips_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_trips" ADD CONSTRAINT "tms_trips_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_trips" ADD CONSTRAINT "tms_trips_driver_id_tms_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."tms_drivers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_trips" ADD CONSTRAINT "tms_trips_carrier_id_carriers_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."carriers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_trips" ADD CONSTRAINT "tms_trips_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_trips" ADD CONSTRAINT "tms_trips_zone_id_tms_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."tms_zones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_trips" ADD CONSTRAINT "tms_trips_delivery_route_id_delivery_routes_id_fk" FOREIGN KEY ("delivery_route_id") REFERENCES "public"."delivery_routes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_vehicle_events" ADD CONSTRAINT "tms_vehicle_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_vehicle_events" ADD CONSTRAINT "tms_vehicle_events_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_vehicles" ADD CONSTRAINT "tms_vehicles_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_vehicles" ADD CONSTRAINT "tms_vehicles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_zones" ADD CONSTRAINT "tms_zones_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tms_driver_logs_idx" ON "tms_driver_logs" USING btree ("driver_id","start_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tms_drivers_code_uq" ON "tms_drivers" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "tms_events_trip_idx" ON "tms_events" USING btree ("trip_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "tms_orders_number_uq" ON "tms_orders" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "tms_orders_status_idx" ON "tms_orders" USING btree ("company_id","status","date");--> statement-breakpoint
CREATE INDEX "tms_orders_trip_idx" ON "tms_orders" USING btree ("trip_id");--> statement-breakpoint
CREATE INDEX "tms_orders_doc_idx" ON "tms_orders" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tms_quotes_number_uq" ON "tms_quotes" USING btree ("company_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "tms_trips_number_uq" ON "tms_trips" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "tms_trips_date_idx" ON "tms_trips" USING btree ("company_id","date");--> statement-breakpoint
CREATE INDEX "tms_vehicle_events_idx" ON "tms_vehicle_events" USING btree ("vehicle_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "tms_zones_code_uq" ON "tms_zones" USING btree ("company_id","code");