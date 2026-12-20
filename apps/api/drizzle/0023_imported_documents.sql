ALTER TABLE "document_series" ADD COLUMN "external" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "imported" boolean DEFAULT false NOT NULL;