ALTER TABLE "customer_contracts" ADD COLUMN "items" jsonb DEFAULT '[]'::jsonb NOT NULL;
