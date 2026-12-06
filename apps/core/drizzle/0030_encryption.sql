CREATE TABLE "tenant_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"version" integer NOT NULL,
	"kms_key_id" varchar(2048) NOT NULL,
	"wrapped" text NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"created_by" varchar(320),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_keys_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "tenant_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cases" ALTER COLUMN "title" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "cases" ALTER COLUMN "applicant_name" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "title" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "client_notifications" ALTER COLUMN "title" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "cases" ADD COLUMN "search_index" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_keys" ADD CONSTRAINT "tenant_keys_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_keys_version_idx" ON "tenant_keys" USING btree ("tenant_id","version");--> statement-breakpoint
CREATE INDEX "cases_search_idx" ON "cases" USING gin ("search_index");--> statement-breakpoint
CREATE POLICY "tenant_keys_tenant_isolation" ON "tenant_keys" AS PERMISSIVE FOR ALL TO "lintelia_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- The API makes keys and retires them; it never changes nor deletes one.
GRANT SELECT, INSERT, UPDATE ("status") ON "tenant_keys" TO lintelia_app;
--> statement-breakpoint
ALTER TABLE "tenant_keys" FORCE ROW LEVEL SECURITY;
