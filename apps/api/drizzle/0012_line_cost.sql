ALTER TABLE "document_lines" ADD COLUMN "unit_cost" numeric(14, 6) DEFAULT '0' NOT NULL;--> statement-breakpoint
CREATE INDEX "doc_lines_product_idx" ON "document_lines" USING btree ("product_id");--> statement-breakpoint
UPDATE "document_lines" l SET "unit_cost" = coalesce((SELECT abs(m.unit_cost) FROM "stock_movements" m WHERE m.document_id = l.document_id AND m.product_id = l.product_id AND m.type IN ('SALE','SHIP') ORDER BY m.created_at LIMIT 1), (SELECT p.average_cost FROM "products" p WHERE p.id = l.product_id), 0);
