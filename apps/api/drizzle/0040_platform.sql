ALTER TABLE "companies" ADD COLUMN "status" varchar(12) DEFAULT 'ACTIVE' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "suspended_reason" varchar(200) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "max_users" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "platform_notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "logo" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "print_settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_platform_admin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "users" SET "is_platform_admin" = true WHERE "id" = (SELECT "id" FROM "users" ORDER BY "created_at" LIMIT 1);--> statement-breakpoint
CREATE TABLE "invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" varchar(64) NOT NULL UNIQUE,
	"email" varchar(200) NOT NULL,
	"name" varchar(200) DEFAULT '' NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE cascade,
	"role" "role" DEFAULT 'USER' NOT NULL,
	"profile_id" uuid,
	"job_title" varchar(60) DEFAULT '' NOT NULL,
	"salesperson_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"software_name" varchar(100) DEFAULT '' NOT NULL,
	"producer_name" varchar(200) DEFAULT '' NOT NULL,
	"producer_tax_id" varchar(20) DEFAULT '' NOT NULL,
	"certificate_number" varchar(20) DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
