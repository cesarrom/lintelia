-- Decision models (docs/plans/18): drafts, immutable published versions, the log of decisions taken, and the versions
-- each case is pinned to. (Written from drizzle-kit's output, whose snapshots miss 0024 to 0026: only our statements.)
CREATE TABLE "decision_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"case_id" uuid,
	"step_id" varchar(128),
	"label" varchar(160),
	"model_id" uuid NOT NULL,
	"model_key" varchar(96) NOT NULL,
	"model_name" varchar(200) NOT NULL,
	"version" integer NOT NULL,
	"checksum" varchar(64) NOT NULL,
	"engine_version" varchar(16) NOT NULL,
	"decisions" text[] NOT NULL,
	"inputs" jsonb NOT NULL,
	"results" jsonb,
	"trace" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warnings" text[] DEFAULT '{}'::text[] NOT NULL,
	"error" jsonb,
	"input_hash" varchar(64) NOT NULL,
	"result_hash" varchar(64) NOT NULL,
	"source" varchar(16) NOT NULL,
	"evaluated_by" varchar(320),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_evaluations_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "decision_evaluations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "decision_models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"key" varchar(96) NOT NULL,
	"name" varchar(200) NOT NULL,
	"description" text,
	"draft" jsonb NOT NULL,
	"created_by" varchar(320),
	"updated_by" varchar(320),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_models_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "decision_models" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "decision_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"model_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"model" jsonb NOT NULL,
	"checksum" varchar(64) NOT NULL,
	"engine_version" varchar(16) NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"published_by" varchar(320) NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_versions_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "decision_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "decision_pins" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "workflow_versions" ADD COLUMN "decision_pins" jsonb;
--> statement-breakpoint
ALTER TABLE "decision_evaluations" ADD CONSTRAINT "decision_evaluations_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "decision_evaluations" ADD CONSTRAINT "decision_evaluations_model_fk" FOREIGN KEY ("tenant_id","model_id") REFERENCES "public"."decision_models"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "decision_evaluations" ADD CONSTRAINT "decision_evaluations_case_fk" FOREIGN KEY ("tenant_id","case_id") REFERENCES "public"."cases"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "decision_models" ADD CONSTRAINT "decision_models_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "decision_versions" ADD CONSTRAINT "decision_versions_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "decision_versions" ADD CONSTRAINT "decision_versions_model_fk" FOREIGN KEY ("tenant_id","model_id") REFERENCES "public"."decision_models"("tenant_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "decision_evaluations_step_idx" ON "decision_evaluations" USING btree ("tenant_id","case_id","label");
--> statement-breakpoint
CREATE INDEX "decision_evaluations_model_idx" ON "decision_evaluations" USING btree ("tenant_id","model_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "decision_models_key_idx" ON "decision_models" USING btree ("tenant_id","key");
--> statement-breakpoint
CREATE UNIQUE INDEX "decision_versions_version_idx" ON "decision_versions" USING btree ("tenant_id","model_id","version");
--> statement-breakpoint
CREATE POLICY "decision_evaluations_tenant_isolation" ON "decision_evaluations" AS PERMISSIVE FOR ALL TO "lintelia_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "decision_models_tenant_isolation" ON "decision_models" AS PERMISSIVE FOR ALL TO "lintelia_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "decision_versions_tenant_isolation" ON "decision_versions" AS PERMISSIVE FOR ALL TO "lintelia_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "decision_models" TO lintelia_app;
--> statement-breakpoint
-- A published version never changes: the application may only say whether new cases use it.
GRANT SELECT, INSERT, UPDATE ("status") ON "decision_versions" TO lintelia_app;
--> statement-breakpoint
-- The log of decisions is append-only, like the audit trail.
GRANT SELECT, INSERT ON "decision_evaluations" TO lintelia_app;
--> statement-breakpoint
ALTER TABLE "decision_models" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "decision_versions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "decision_evaluations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER decision_evaluations_live AFTER INSERT ON "decision_evaluations" FOR EACH ROW EXECUTE FUNCTION lintelia_live_case_notify();
