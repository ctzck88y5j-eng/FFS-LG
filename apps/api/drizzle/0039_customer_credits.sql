ALTER TABLE "receipts" ADD COLUMN "excess_amount" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "credit_used" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
CREATE TABLE "customer_credits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE cascade,
	"customer_id" uuid NOT NULL REFERENCES "customers"("id"),
	"receipt_id" uuid REFERENCES "receipts"("id"),
	"date" date NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"open_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" varchar(1) DEFAULT 'N' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "customer_credits_customer_idx" ON "customer_credits" ("company_id","customer_id");--> statement-breakpoint
CREATE TABLE "customer_credit_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE cascade,
	"credit_id" uuid NOT NULL REFERENCES "customer_credits"("id"),
	"customer_id" uuid NOT NULL REFERENCES "customers"("id"),
	"kind" varchar(10) NOT NULL,
	"receipt_id" uuid REFERENCES "receipts"("id"),
	"date" date NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"payment_method" varchar(2),
	"account_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"status" varchar(1) DEFAULT 'N' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "customer_credit_moves_credit_idx" ON "customer_credit_moves" ("credit_id");
