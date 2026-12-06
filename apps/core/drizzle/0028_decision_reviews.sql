CREATE TABLE "decision_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"model_id" uuid NOT NULL,
	"model" jsonb NOT NULL,
	"checksum" varchar(64) NOT NULL,
	"report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"base_version" integer,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"submitted_by_id" uuid,
	"submitted_by" varchar(320) NOT NULL,
	"authors" text[] DEFAULT '{}'::text[] NOT NULL,
	"decided_by_id" uuid,
	"decided_by" varchar(320),
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_reviews_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "decision_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "decision_models" ADD COLUMN "draft_authors" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "decision_versions" ADD COLUMN "approved_by" varchar(320);--> statement-breakpoint
ALTER TABLE "decision_versions" ADD COLUMN "review_id" uuid;--> statement-breakpoint
ALTER TABLE "decision_reviews" ADD CONSTRAINT "decision_reviews_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_reviews" ADD CONSTRAINT "decision_reviews_model_fk" FOREIGN KEY ("tenant_id","model_id") REFERENCES "public"."decision_models"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "decision_reviews_pending_idx" ON "decision_reviews" USING btree ("tenant_id","model_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "decision_reviews_model_idx" ON "decision_reviews" USING btree ("tenant_id","model_id","created_at");--> statement-breakpoint
CREATE POLICY "decision_reviews_tenant_isolation" ON "decision_reviews" AS PERMISSIVE FOR ALL TO "lintelia_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- What was submitted never changes; only what was decided about it, once.
GRANT SELECT, INSERT, UPDATE ("status", "decided_by_id", "decided_by", "decided_at", "decision_reason") ON "decision_reviews" TO lintelia_app;
--> statement-breakpoint
ALTER TABLE "decision_reviews" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Nobody approves their own work, whatever the application does.
ALTER TABLE "decision_reviews" ADD CONSTRAINT "decision_reviews_second_person" CHECK (status <> 'approved' OR (decided_by IS NOT NULL AND lower(decided_by) <> lower(submitted_by) AND NOT (lower(decided_by) = ANY (authors))));
--> statement-breakpoint
CREATE FUNCTION lintelia_decision_review_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' THEN RAISE EXCEPTION 'this review was decided (%)', OLD.status USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER decision_reviews_once BEFORE UPDATE OF "status", "checksum" ON "decision_reviews" FOR EACH ROW EXECUTE FUNCTION lintelia_decision_review_once();
--> statement-breakpoint
-- A version exists only for an approved review of the same model, with the same checksum.
CREATE FUNCTION lintelia_decision_version_approved() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "decision_reviews" r
    WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.review_id AND r.model_id = NEW.model_id AND r.status = 'approved'
      AND r.checksum = NEW.checksum AND r.decided_by = NEW.approved_by AND r.submitted_by = NEW.published_by
  ) THEN RAISE EXCEPTION 'a decision version needs the approval of a second person' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER decision_versions_approved BEFORE INSERT ON "decision_versions" FOR EACH ROW EXECUTE FUNCTION lintelia_decision_version_approved();
--> statement-breakpoint
UPDATE "decision_models" SET "draft_authors" = ARRAY[lower("updated_by")] WHERE "updated_by" IS NOT NULL;
