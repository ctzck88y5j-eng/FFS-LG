ALTER TABLE "products" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "products" p SET "supplier_id" = pt."supplier_id" FROM "partners" pt WHERE pt."id" = p."partner_id" AND pt."supplier_id" IS NOT NULL AND p."supplier_id" IS NULL;--> statement-breakpoint
UPDATE "products" p SET "supplier_id" = x."supplier_id" FROM (
  SELECT DISTINCT ON (l."product_id") l."product_id", d."supplier_id"
  FROM "purchase_lines" l JOIN "purchase_documents" d ON d."id" = l."document_id"
  WHERE l."product_id" IS NOT NULL AND d."status" <> 'A'
  GROUP BY l."product_id", d."supplier_id" ORDER BY l."product_id", count(*) DESC
) x WHERE x."product_id" = p."id" AND p."supplier_id" IS NULL;--> statement-breakpoint
UPDATE "products" p SET "supplier_id" = sp."supplier_id" FROM "supplier_products" sp
WHERE sp."product_id" = p."id" AND p."supplier_id" IS NULL
  AND (SELECT count(*) FROM "supplier_products" s2 WHERE s2."product_id" = p."id") = 1;
