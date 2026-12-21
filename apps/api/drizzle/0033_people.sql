CREATE TABLE "hr_announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"audience" varchar(100) DEFAULT '' NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"author" varchar(100) DEFAULT '' NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires" date
);
--> statement-breakpoint
CREATE TABLE "hr_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" varchar(12) NOT NULL,
	"description" varchar(150) NOT NULL,
	"serial" varchar(60) DEFAULT '' NOT NULL,
	"plate" varchar(20) DEFAULT '' NOT NULL,
	"vehicle_id" uuid,
	"value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"employee_id" uuid,
	"assigned_at" date,
	"returned_at" date,
	"private_use" boolean DEFAULT false NOT NULL,
	"status" varchar(10) DEFAULT 'DISPONIVEL' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"clock_in" varchar(5) DEFAULT '' NOT NULL,
	"clock_out" varchar(5) DEFAULT '' NOT NULL,
	"break_min" integer DEFAULT 0 NOT NULL,
	"worked_min" integer DEFAULT 0 NOT NULL,
	"expected_min" integer DEFAULT 0 NOT NULL,
	"late_min" integer DEFAULT 0 NOT NULL,
	"source" varchar(10) DEFAULT 'MANUAL' NOT NULL,
	"status" varchar(10) DEFAULT 'OK' NOT NULL,
	"notes" varchar(300) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_benefits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" varchar(15) NOT NULL,
	"description" varchar(150) DEFAULT '' NOT NULL,
	"provider" varchar(100) DEFAULT '' NOT NULL,
	"monthly_cost" numeric(18, 2) DEFAULT '0' NOT NULL,
	"employee_share" numeric(18, 2) DEFAULT '0' NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_bonuses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"period" varchar(7) NOT NULL,
	"kind" varchar(15) DEFAULT 'DESEMPENHO' NOT NULL,
	"description" varchar(100) DEFAULT '' NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"irs" boolean DEFAULT true NOT NULL,
	"ss" boolean DEFAULT true NOT NULL,
	"status" varchar(10) DEFAULT 'PROPOSTO' NOT NULL,
	"payroll_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_budget" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"cost_center_id" uuid,
	"department" varchar(100) DEFAULT '' NOT NULL,
	"headcount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" varchar(300) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"job_id" uuid,
	"name" varchar(150) NOT NULL,
	"email" varchar(200) DEFAULT '' NOT NULL,
	"phone" varchar(50) DEFAULT '' NOT NULL,
	"city" varchar(100) DEFAULT '' NOT NULL,
	"source" varchar(30) DEFAULT '' NOT NULL,
	"stage" varchar(12) DEFAULT 'NOVO' NOT NULL,
	"rating" integer DEFAULT 0 NOT NULL,
	"expected_salary" numeric(18, 2) DEFAULT '0' NOT NULL,
	"available_from" date,
	"notes" text DEFAULT '' NOT NULL,
	"employee_id" uuid,
	"cv_name" varchar(200) DEFAULT '' NOT NULL,
	"cv_mime" varchar(100) DEFAULT '' NOT NULL,
	"cv" "bytea",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_certifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"name" varchar(150) NOT NULL,
	"issuer" varchar(100) DEFAULT '' NOT NULL,
	"number" varchar(60) DEFAULT '' NOT NULL,
	"issued" date,
	"expires" date,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_competencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"category" varchar(15) DEFAULT 'TECNICA' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"trial_days" integer DEFAULT 0 NOT NULL,
	"job_title" varchar(100) DEFAULT '' NOT NULL,
	"department" varchar(100) DEFAULT '' NOT NULL,
	"base_salary" numeric(18, 2) DEFAULT '0' NOT NULL,
	"weekly_hours" numeric(5, 2) DEFAULT '40' NOT NULL,
	"renewals" integer DEFAULT 0 NOT NULL,
	"status" varchar(10) DEFAULT 'ATIVO' NOT NULL,
	"reason" varchar(200) DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_cost_centers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(100) NOT NULL,
	"budget" numeric(18, 2) DEFAULT '0' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(20) DEFAULT '' NOT NULL,
	"name" varchar(100) NOT NULL,
	"parent_id" uuid,
	"manager_id" uuid,
	"cost_center_id" uuid,
	"color" varchar(7) DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"name" varchar(200) NOT NULL,
	"issued" date,
	"expires" date,
	"file_name" varchar(200) DEFAULT '' NOT NULL,
	"mime" varchar(100) DEFAULT '' NOT NULL,
	"size" integer DEFAULT 0 NOT NULL,
	"file" "bytea",
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_employee_competencies" (
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"competency_id" uuid NOT NULL,
	"level" integer DEFAULT 0 NOT NULL,
	"assessed_at" date,
	CONSTRAINT "hr_employee_competencies_employee_id_competency_id_pk" PRIMARY KEY("employee_id","competency_id")
);
--> statement-breakpoint
CREATE TABLE "hr_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"category" varchar(12) NOT NULL,
	"description" varchar(200) DEFAULT '' NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat" numeric(18, 2) DEFAULT '0' NOT NULL,
	"km" numeric(12, 2) DEFAULT '0' NOT NULL,
	"status" varchar(10) DEFAULT 'SUBMETIDA' NOT NULL,
	"receipt_name" varchar(200) DEFAULT '' NOT NULL,
	"receipt_mime" varchar(100) DEFAULT '' NOT NULL,
	"receipt" "bytea",
	"decision_notes" varchar(300) DEFAULT '' NOT NULL,
	"decided_by" uuid,
	"paid_at" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid,
	"department" varchar(100) DEFAULT '' NOT NULL,
	"year" integer NOT NULL,
	"title" varchar(200) NOT NULL,
	"metric" varchar(100) DEFAULT '' NOT NULL,
	"target" numeric(12, 2) DEFAULT '0' NOT NULL,
	"actual" numeric(12, 2) DEFAULT '0' NOT NULL,
	"weight" integer DEFAULT 0 NOT NULL,
	"due_date" date,
	"status" varchar(10) DEFAULT 'ABERTO' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_interviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"candidate_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"kind" varchar(12) DEFAULT 'PRESENCIAL' NOT NULL,
	"interviewer" varchar(100) DEFAULT '' NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"status" varchar(10) DEFAULT 'AGENDADA' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" varchar(150) NOT NULL,
	"department" varchar(100) DEFAULT '' NOT NULL,
	"position_id" uuid,
	"openings" integer DEFAULT 1 NOT NULL,
	"status" varchar(10) DEFAULT 'ABERTA' NOT NULL,
	"opened_at" date NOT NULL,
	"target_date" date,
	"contract_type" varchar(20) DEFAULT '' NOT NULL,
	"location" varchar(100) DEFAULT '' NOT NULL,
	"salary_min" numeric(18, 2) DEFAULT '0' NOT NULL,
	"salary_max" numeric(18, 2) DEFAULT '0' NOT NULL,
	"channels" varchar(300) DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"type" varchar(20) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"days" integer DEFAULT 0 NOT NULL,
	"status" varchar(10) DEFAULT 'PEDIDO' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"decision_notes" varchar(300) DEFAULT '' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"absence_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_obligations_done" (
	"company_id" uuid NOT NULL,
	"key" varchar(40) NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	CONSTRAINT "hr_obligations_done_company_id_key_pk" PRIMARY KEY("company_id","key")
);
--> statement-breakpoint
CREATE TABLE "hr_overtime" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"hours" numeric(6, 2) NOT NULL,
	"kind" varchar(10) DEFAULT 'DIA_UTIL' NOT NULL,
	"reason" varchar(300) DEFAULT '' NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" varchar(10) DEFAULT 'PEDIDO' NOT NULL,
	"payroll_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_people_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"automations" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"category" varchar(40) DEFAULT '' NOT NULL,
	"version" varchar(10) DEFAULT '' NOT NULL,
	"effective" date,
	"body" text DEFAULT '' NOT NULL,
	"requires_ack" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_policy_acks" (
	"company_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_policy_acks_policy_id_employee_id_pk" PRIMARY KEY("policy_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "hr_positions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"department" varchar(100) DEFAULT '' NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"grade" varchar(20) DEFAULT '' NOT NULL,
	"min_salary" numeric(18, 2) DEFAULT '0' NOT NULL,
	"max_salary" numeric(18, 2) DEFAULT '0' NOT NULL,
	"headcount" integer DEFAULT 1 NOT NULL,
	"next_position_id" uuid,
	"key_role" boolean DEFAULT false NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"competencies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_recognitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"from_name" varchar(100) DEFAULT '' NOT NULL,
	"value" varchar(40) DEFAULT '' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"points" integer DEFAULT 10 NOT NULL,
	"date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"period" varchar(20) DEFAULT '' NOT NULL,
	"reviewer" varchar(100) DEFAULT '' NOT NULL,
	"scores" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"overall" numeric(3, 2) DEFAULT '0' NOT NULL,
	"performance" integer DEFAULT 2 NOT NULL,
	"potential" integer DEFAULT 2 NOT NULL,
	"strengths" text DEFAULT '' NOT NULL,
	"improvements" text DEFAULT '' NOT NULL,
	"status" varchar(10) DEFAULT 'RASCUNHO' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_rosters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"shift_id" uuid,
	"note" varchar(100) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_safety" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid,
	"kind" varchar(15) NOT NULL,
	"date" date NOT NULL,
	"severity" varchar(10) DEFAULT '' NOT NULL,
	"days_lost" integer DEFAULT 0 NOT NULL,
	"next_date" date,
	"status" varchar(10) DEFAULT 'ABERTO' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_salary_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"old_salary" numeric(18, 2) DEFAULT '0' NOT NULL,
	"new_salary" numeric(18, 2) DEFAULT '0' NOT NULL,
	"reason" varchar(15) DEFAULT 'ATUALIZACAO' NOT NULL,
	"notes" varchar(300) DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(10) NOT NULL,
	"name" varchar(100) NOT NULL,
	"start_time" varchar(5) NOT NULL,
	"end_time" varchar(5) NOT NULL,
	"break_min" integer DEFAULT 60 NOT NULL,
	"color" varchar(7) DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_succession" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"position_id" uuid,
	"holder_id" uuid,
	"successor_id" uuid,
	"readiness" varchar(10) DEFAULT '1_2_ANOS' NOT NULL,
	"risk" varchar(6) DEFAULT 'MEDIO' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_survey_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"survey_id" uuid NOT NULL,
	"department" varchar(100) DEFAULT '' NOT NULL,
	"enps" integer,
	"scores" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_surveys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"title" varchar(150) NOT NULL,
	"kind" varchar(10) DEFAULT 'CLIMA' NOT NULL,
	"status" varchar(10) DEFAULT 'ABERTO' NOT NULL,
	"opened_at" date NOT NULL,
	"closed_at" date,
	"questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" varchar(12) DEFAULT 'ONBOARDING' NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"title" varchar(200) NOT NULL,
	"owner" varchar(100) DEFAULT '' NOT NULL,
	"due_date" date,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_training_attendees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"training_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"status" varchar(10) DEFAULT 'INSCRITO' NOT NULL,
	"hours" numeric(12, 2) DEFAULT '0' NOT NULL,
	"score" numeric(12, 2) DEFAULT '0' NOT NULL,
	"certificate" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_trainings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"area" varchar(60) DEFAULT '' NOT NULL,
	"provider" varchar(100) DEFAULT '' NOT NULL,
	"kind" varchar(10) DEFAULT 'INTERNA' NOT NULL,
	"hours" numeric(12, 2) DEFAULT '0' NOT NULL,
	"cost" numeric(18, 2) DEFAULT '0' NOT NULL,
	"start_date" date,
	"end_date" date,
	"status" varchar(10) DEFAULT 'PLANEADA' NOT NULL,
	"mandatory" boolean DEFAULT false NOT NULL,
	"competency_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_travel" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"employee_id" uuid NOT NULL,
	"purpose" varchar(200) DEFAULT '' NOT NULL,
	"destination" varchar(150) DEFAULT '' NOT NULL,
	"international" boolean DEFAULT false NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"days" numeric(12, 2) DEFAULT '0' NOT NULL,
	"daily_rate" numeric(12, 2) DEFAULT '0' NOT NULL,
	"allowance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"km" numeric(12, 2) DEFAULT '0' NOT NULL,
	"km_rate" numeric(6, 3) DEFAULT '0' NOT NULL,
	"km_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" varchar(10) DEFAULT 'PEDIDO' NOT NULL,
	"payroll_run_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "manager_id" uuid;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "cost_center_id" uuid;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "gender" varchar(1) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "exit_reason" varchar(20) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_announcements" ADD CONSTRAINT "hr_announcements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_assets" ADD CONSTRAINT "hr_assets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_assets" ADD CONSTRAINT "hr_assets_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_assets" ADD CONSTRAINT "hr_assets_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_benefits" ADD CONSTRAINT "hr_benefits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_benefits" ADD CONSTRAINT "hr_benefits_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_bonuses" ADD CONSTRAINT "hr_bonuses_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_bonuses" ADD CONSTRAINT "hr_bonuses_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_bonuses" ADD CONSTRAINT "hr_bonuses_payroll_run_id_payroll_runs_id_fk" FOREIGN KEY ("payroll_run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_budget" ADD CONSTRAINT "hr_budget_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_budget" ADD CONSTRAINT "hr_budget_cost_center_id_hr_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."hr_cost_centers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_candidates" ADD CONSTRAINT "hr_candidates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_candidates" ADD CONSTRAINT "hr_candidates_job_id_hr_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."hr_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_candidates" ADD CONSTRAINT "hr_candidates_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_certifications" ADD CONSTRAINT "hr_certifications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_certifications" ADD CONSTRAINT "hr_certifications_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_competencies" ADD CONSTRAINT "hr_competencies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_contracts" ADD CONSTRAINT "hr_contracts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_contracts" ADD CONSTRAINT "hr_contracts_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_cost_centers" ADD CONSTRAINT "hr_cost_centers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_departments" ADD CONSTRAINT "hr_departments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_departments" ADD CONSTRAINT "hr_departments_manager_id_employees_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_departments" ADD CONSTRAINT "hr_departments_cost_center_id_hr_cost_centers_id_fk" FOREIGN KEY ("cost_center_id") REFERENCES "public"."hr_cost_centers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_documents" ADD CONSTRAINT "hr_documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_documents" ADD CONSTRAINT "hr_documents_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_competencies" ADD CONSTRAINT "hr_employee_competencies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_competencies" ADD CONSTRAINT "hr_employee_competencies_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_competencies" ADD CONSTRAINT "hr_employee_competencies_competency_id_hr_competencies_id_fk" FOREIGN KEY ("competency_id") REFERENCES "public"."hr_competencies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_expenses" ADD CONSTRAINT "hr_expenses_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_expenses" ADD CONSTRAINT "hr_expenses_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_goals" ADD CONSTRAINT "hr_goals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_goals" ADD CONSTRAINT "hr_goals_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_interviews" ADD CONSTRAINT "hr_interviews_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_interviews" ADD CONSTRAINT "hr_interviews_candidate_id_hr_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."hr_candidates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_jobs" ADD CONSTRAINT "hr_jobs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_jobs" ADD CONSTRAINT "hr_jobs_position_id_hr_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."hr_positions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_absence_id_absences_id_fk" FOREIGN KEY ("absence_id") REFERENCES "public"."absences"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_obligations_done" ADD CONSTRAINT "hr_obligations_done_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_overtime" ADD CONSTRAINT "hr_overtime_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_overtime" ADD CONSTRAINT "hr_overtime_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_overtime" ADD CONSTRAINT "hr_overtime_payroll_run_id_payroll_runs_id_fk" FOREIGN KEY ("payroll_run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_people_settings" ADD CONSTRAINT "hr_people_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_policies" ADD CONSTRAINT "hr_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_policy_acks" ADD CONSTRAINT "hr_policy_acks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_policy_acks" ADD CONSTRAINT "hr_policy_acks_policy_id_hr_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."hr_policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_policy_acks" ADD CONSTRAINT "hr_policy_acks_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_positions" ADD CONSTRAINT "hr_positions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_recognitions" ADD CONSTRAINT "hr_recognitions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_recognitions" ADD CONSTRAINT "hr_recognitions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_reviews" ADD CONSTRAINT "hr_reviews_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_reviews" ADD CONSTRAINT "hr_reviews_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_rosters" ADD CONSTRAINT "hr_rosters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_rosters" ADD CONSTRAINT "hr_rosters_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_rosters" ADD CONSTRAINT "hr_rosters_shift_id_hr_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."hr_shifts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_safety" ADD CONSTRAINT "hr_safety_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_safety" ADD CONSTRAINT "hr_safety_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_salary_changes" ADD CONSTRAINT "hr_salary_changes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_salary_changes" ADD CONSTRAINT "hr_salary_changes_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_shifts" ADD CONSTRAINT "hr_shifts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_succession" ADD CONSTRAINT "hr_succession_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_succession" ADD CONSTRAINT "hr_succession_position_id_hr_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "public"."hr_positions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_succession" ADD CONSTRAINT "hr_succession_holder_id_employees_id_fk" FOREIGN KEY ("holder_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_succession" ADD CONSTRAINT "hr_succession_successor_id_employees_id_fk" FOREIGN KEY ("successor_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_survey_responses" ADD CONSTRAINT "hr_survey_responses_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_survey_responses" ADD CONSTRAINT "hr_survey_responses_survey_id_hr_surveys_id_fk" FOREIGN KEY ("survey_id") REFERENCES "public"."hr_surveys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_surveys" ADD CONSTRAINT "hr_surveys_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_tasks" ADD CONSTRAINT "hr_tasks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_tasks" ADD CONSTRAINT "hr_tasks_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_training_attendees" ADD CONSTRAINT "hr_training_attendees_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_training_attendees" ADD CONSTRAINT "hr_training_attendees_training_id_hr_trainings_id_fk" FOREIGN KEY ("training_id") REFERENCES "public"."hr_trainings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_training_attendees" ADD CONSTRAINT "hr_training_attendees_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_trainings" ADD CONSTRAINT "hr_trainings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_trainings" ADD CONSTRAINT "hr_trainings_competency_id_hr_competencies_id_fk" FOREIGN KEY ("competency_id") REFERENCES "public"."hr_competencies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_travel" ADD CONSTRAINT "hr_travel_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_travel" ADD CONSTRAINT "hr_travel_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_travel" ADD CONSTRAINT "hr_travel_payroll_run_id_payroll_runs_id_fk" FOREIGN KEY ("payroll_run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hr_assets_idx" ON "hr_assets" USING btree ("company_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_attendance_uq" ON "hr_attendance" USING btree ("employee_id","date");--> statement-breakpoint
CREATE INDEX "hr_attendance_date_idx" ON "hr_attendance" USING btree ("company_id","date");--> statement-breakpoint
CREATE INDEX "hr_benefits_emp_idx" ON "hr_benefits" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "hr_bonuses_idx" ON "hr_bonuses" USING btree ("company_id","period");--> statement-breakpoint
CREATE INDEX "hr_budget_idx" ON "hr_budget" USING btree ("company_id","year");--> statement-breakpoint
CREATE INDEX "hr_candidates_job_idx" ON "hr_candidates" USING btree ("company_id","job_id");--> statement-breakpoint
CREATE INDEX "hr_certifications_emp_idx" ON "hr_certifications" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_competencies_uq" ON "hr_competencies" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "hr_contracts_emp_idx" ON "hr_contracts" USING btree ("employee_id","start_date");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_cost_centers_uq" ON "hr_cost_centers" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_departments_uq" ON "hr_departments" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "hr_documents_emp_idx" ON "hr_documents" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_expenses_number_uq" ON "hr_expenses" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "hr_goals_idx" ON "hr_goals" USING btree ("company_id","year");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_jobs_number_uq" ON "hr_jobs" USING btree ("company_id","number");--> statement-breakpoint
CREATE INDEX "hr_leave_requests_idx" ON "hr_leave_requests" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "hr_overtime_emp_idx" ON "hr_overtime" USING btree ("company_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_positions_uq" ON "hr_positions" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "hr_recognitions_idx" ON "hr_recognitions" USING btree ("company_id","date");--> statement-breakpoint
CREATE INDEX "hr_reviews_idx" ON "hr_reviews" USING btree ("company_id","year");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_rosters_uq" ON "hr_rosters" USING btree ("employee_id","date");--> statement-breakpoint
CREATE INDEX "hr_rosters_date_idx" ON "hr_rosters" USING btree ("company_id","date");--> statement-breakpoint
CREATE INDEX "hr_safety_idx" ON "hr_safety" USING btree ("company_id","date");--> statement-breakpoint
CREATE INDEX "hr_salary_changes_emp_idx" ON "hr_salary_changes" USING btree ("employee_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_shifts_uq" ON "hr_shifts" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "hr_survey_responses_idx" ON "hr_survey_responses" USING btree ("survey_id");--> statement-breakpoint
CREATE INDEX "hr_tasks_emp_idx" ON "hr_tasks" USING btree ("employee_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_training_attendees_uq" ON "hr_training_attendees" USING btree ("training_id","employee_id");--> statement-breakpoint
CREATE INDEX "hr_trainings_idx" ON "hr_trainings" USING btree ("company_id","start_date");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_travel_number_uq" ON "hr_travel" USING btree ("company_id","number");