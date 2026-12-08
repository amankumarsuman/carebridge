ALTER TYPE "public"."otp_purpose" ADD VALUE 'login';--> statement-breakpoint
CREATE TABLE "patient_family_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_patient_id" uuid NOT NULL,
	"invitee_patient_id" uuid,
	"invitee_code_entered" text NOT NULL,
	"relationship" "family_relationship" NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL,
	"responded_at" timestamp with time zone,
	"responded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patient_merge_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"survivor_patient_id" uuid NOT NULL,
	"duplicate_patient_id" uuid NOT NULL,
	"history_id" uuid,
	"reason" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"moved" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_merge_requests_two_person" CHECK ("patient_merge_requests"."decided_by" is null or "patient_merge_requests"."decided_by" <> "patient_merge_requests"."requested_by"),
	CONSTRAINT "patient_merge_requests_distinct" CHECK ("patient_merge_requests"."survivor_patient_id" <> "patient_merge_requests"."duplicate_patient_id")
);
--> statement-breakpoint
ALTER TABLE "patient_documents" ADD COLUMN "scan_status" text DEFAULT 'unscanned' NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_documents" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_documents" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "patient_family_members" ADD COLUMN "authorized_by_member_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "patient_family_members" ADD COLUMN "revoked_by" uuid;--> statement-breakpoint
ALTER TABLE "patient_merge_history" ADD COLUMN "manifest" jsonb;--> statement-breakpoint
ALTER TABLE "patient_merge_history" ADD COLUMN "kind" text DEFAULT 'merge' NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_merge_history" ADD COLUMN "reverses_id" uuid;--> statement-breakpoint
ALTER TABLE "patient_family_invitations" ADD CONSTRAINT "patient_family_invitations_owner_patient_id_patients_id_fk" FOREIGN KEY ("owner_patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_family_invitations" ADD CONSTRAINT "patient_family_invitations_invitee_patient_id_patients_id_fk" FOREIGN KEY ("invitee_patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_family_invitations" ADD CONSTRAINT "patient_family_invitations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_family_invitations" ADD CONSTRAINT "patient_family_invitations_responded_by_users_id_fk" FOREIGN KEY ("responded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_requests" ADD CONSTRAINT "patient_merge_requests_survivor_patient_id_patients_id_fk" FOREIGN KEY ("survivor_patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_requests" ADD CONSTRAINT "patient_merge_requests_duplicate_patient_id_patients_id_fk" FOREIGN KEY ("duplicate_patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_requests" ADD CONSTRAINT "patient_merge_requests_history_id_patient_merge_history_id_fk" FOREIGN KEY ("history_id") REFERENCES "public"."patient_merge_history"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_requests" ADD CONSTRAINT "patient_merge_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_requests" ADD CONSTRAINT "patient_merge_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "patient_family_invitations_invitee_idx" ON "patient_family_invitations" USING btree ("invitee_patient_id","status");--> statement-breakpoint
CREATE INDEX "patient_family_invitations_owner_idx" ON "patient_family_invitations" USING btree ("owner_patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "patient_merge_requests_pending_idx" ON "patient_merge_requests" USING btree ("survivor_patient_id","duplicate_patient_id","kind") WHERE "patient_merge_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "patient_merge_requests_status_idx" ON "patient_merge_requests" USING btree ("status","requested_at");--> statement-breakpoint
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_family_members" ADD CONSTRAINT "patient_family_members_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;