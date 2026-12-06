CREATE TABLE "client_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"token" text NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"platform" varchar(16) NOT NULL,
	"app_version" varchar(32),
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_devices_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "client_devices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "client_devices" ADD CONSTRAINT "client_devices_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_devices" ADD CONSTRAINT "client_devices_client_fk" FOREIGN KEY ("tenant_id","client_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "client_devices_token_idx" ON "client_devices" USING btree ("tenant_id","token_hash");--> statement-breakpoint
CREATE INDEX "client_devices_client_idx" ON "client_devices" USING btree ("tenant_id","client_id");--> statement-breakpoint
CREATE POLICY "client_devices_tenant_isolation" ON "client_devices" AS PERMISSIVE FOR ALL TO "lintelia_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "client_devices" TO lintelia_app;
--> statement-breakpoint
ALTER TABLE "client_devices" FORCE ROW LEVEL SECURITY;
