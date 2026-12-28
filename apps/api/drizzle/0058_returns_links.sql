ALTER TABLE "wms_returns" ADD COLUMN IF NOT EXISTS "credit_document_id" uuid;--> statement-breakpoint
ALTER TABLE "wms_returns" ADD COLUMN IF NOT EXISTS "purchase_document_id" uuid;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wms_returns_document_idx" ON "wms_returns" ("document_id");
