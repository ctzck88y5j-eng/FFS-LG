CREATE TABLE "delivery_route_pickings" (
	"company_id" uuid NOT NULL,
	"route_id" uuid NOT NULL,
	"picking_id" uuid NOT NULL,
	CONSTRAINT "delivery_route_pickings_route_id_picking_id_pk" PRIMARY KEY("route_id","picking_id")
);
--> statement-breakpoint
CREATE TABLE "delivery_route_stops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"route_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"address" varchar(200) DEFAULT '' NOT NULL,
	"postal_code" varchar(20) DEFAULT '' NOT NULL,
	"city" varchar(100) DEFAULT '' NOT NULL,
	"status" varchar(10) DEFAULT 'PENDING' NOT NULL,
	"notes" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"date" date NOT NULL,
	"status" varchar(10) DEFAULT 'OPEN' NOT NULL,
	"vehicle_id" uuid,
	"driver" varchar(100) DEFAULT '' NOT NULL,
	"origin" varchar(300) DEFAULT '' NOT NULL,
	"optimized_by" varchar(10) DEFAULT '' NOT NULL,
	"distance_km" numeric(10, 1),
	"duration_min" integer,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "delivery_route_pickings" ADD CONSTRAINT "delivery_route_pickings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_route_pickings" ADD CONSTRAINT "delivery_route_pickings_route_id_delivery_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."delivery_routes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_route_pickings" ADD CONSTRAINT "delivery_route_pickings_picking_id_picking_lists_id_fk" FOREIGN KEY ("picking_id") REFERENCES "public"."picking_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_route_stops" ADD CONSTRAINT "delivery_route_stops_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_route_stops" ADD CONSTRAINT "delivery_route_stops_route_id_delivery_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."delivery_routes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_route_stops" ADD CONSTRAINT "delivery_route_stops_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_route_pickings_pk_idx" ON "delivery_route_pickings" USING btree ("picking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_route_stops_uq" ON "delivery_route_stops" USING btree ("route_id","document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_routes_number_uq" ON "delivery_routes" USING btree ("company_id","number");