CREATE TABLE "product_families" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"parent_id" uuid,
	"code" varchar(20) DEFAULT '' NOT NULL,
	"name" varchar(60) NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "family" SET DATA TYPE varchar(250);--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "family" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "family_id" uuid;--> statement-breakpoint
ALTER TABLE "product_families" ADD CONSTRAINT "product_families_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_families" ADD CONSTRAINT "product_families_parent_id_product_families_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."product_families"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_families_parent_idx" ON "product_families" USING btree ("company_id","parent_id");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_family_id_product_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."product_families"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
INSERT INTO "product_families" ("company_id", "name")
SELECT DISTINCT "company_id", "family" FROM "products" WHERE "family" <> '';--> statement-breakpoint
UPDATE "products" p SET "family_id" = f."id" FROM "product_families" f
WHERE f."company_id" = p."company_id" AND f."parent_id" IS NULL AND f."name" = p."family";
