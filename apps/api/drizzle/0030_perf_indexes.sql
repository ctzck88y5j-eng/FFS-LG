CREATE INDEX "doc_lines_origin_idx" ON "document_lines" USING btree ("origin_line_id");--> statement-breakpoint
CREATE INDEX "documents_origin_idx" ON "documents" USING btree ("origin_document_id");--> statement-breakpoint
CREATE INDEX "documents_type_date_idx" ON "documents" USING btree ("company_id","document_type","date");--> statement-breakpoint
CREATE INDEX "documents_salesperson_idx" ON "documents" USING btree ("salesperson_id");