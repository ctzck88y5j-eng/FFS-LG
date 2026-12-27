-- Índices para as consultas mais usadas (conta corrente, recibos, stocks por armazém, tesouraria, compras)
CREATE INDEX IF NOT EXISTS "receipt_lines_receipt_idx" ON "receipt_lines" ("receipt_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "receipt_lines_document_idx" ON "receipt_lines" ("document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "receipts_customer_idx" ON "receipts" ("company_id", "customer_id", "date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "treasury_mov_company_date_idx" ON "treasury_movements" ("company_id", "date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_mov_wh_product_idx" ON "stock_movements" ("company_id", "warehouse_id", "product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_lines_product_idx" ON "purchase_lines" ("product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "documents_supplier_idx" ON "documents" ("company_id", "supplier_id") WHERE "supplier_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proposals_customer_idx" ON "proposals" ("company_id", "customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_payments_supplier_idx" ON "supplier_payments" ("company_id", "supplier_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "visits_customer_idx" ON "visits" ("company_id", "customer_id");
