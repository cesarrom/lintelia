CREATE TABLE "case_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"label" varchar(160) NOT NULL,
	"kind" varchar(32) NOT NULL,
	"title" varchar(200) NOT NULL,
	"body" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"due_at" timestamp with time zone,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivery" varchar(16) NOT NULL,
	"sha256" varchar(64) NOT NULL,
	CONSTRAINT "case_notices_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "case_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "case_notices" ADD CONSTRAINT "case_notices_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_notices" ADD CONSTRAINT "case_notices_case_fk" FOREIGN KEY ("tenant_id","case_id") REFERENCES "public"."cases"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "case_notices_step_idx" ON "case_notices" USING btree ("tenant_id","case_id","label");--> statement-breakpoint
CREATE POLICY "case_notices_tenant_isolation" ON "case_notices" AS PERMISSIVE FOR ALL TO "lintelia_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT ON "case_notices" TO lintelia_app;
--> statement-breakpoint
ALTER TABLE "case_notices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER case_notices_live AFTER INSERT ON "case_notices" FOR EACH ROW EXECUTE FUNCTION lintelia_live_case_notify();
