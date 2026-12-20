ALTER TABLE "partners" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "is_partner" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "partners_supplier_uq" ON "partners" USING btree ("supplier_id");