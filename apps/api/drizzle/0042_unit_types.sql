CREATE TABLE IF NOT EXISTS "unit_types" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE cascade,
  "code" varchar(10) NOT NULL,
  "name" varchar(60) NOT NULL,
  "kind" varchar(10) DEFAULT 'embalagem' NOT NULL,
  "length_cm" numeric(10, 2),
  "width_cm" numeric(10, 2),
  "height_cm" numeric(10, 2),
  "tare_kg" numeric(10, 3),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "unit_types_company_code_idx" ON "unit_types" ("company_id","code");
