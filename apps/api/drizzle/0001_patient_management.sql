CREATE TYPE "public"."access_basis" AS ENUM('self', 'representative', 'org_association', 'care_relationship', 'break_glass', 'admin');--> statement-breakpoint
CREATE TYPE "public"."access_outcome" AS ENUM('allowed', 'denied');--> statement-breakpoint
CREATE TYPE "public"."address_kind" AS ENUM('home', 'mailing');--> statement-breakpoint
CREATE TYPE "public"."blood_group" AS ENUM('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-');--> statement-breakpoint
CREATE TYPE "public"."care_basis" AS ENUM('registration', 'verified_link', 'assigned');--> statement-breakpoint
CREATE TYPE "public"."consent_method" AS ENUM('self', 'representative', 'staff_on_behalf');--> statement-breakpoint
CREATE TYPE "public"."consent_purpose" AS ENUM('privacy_notice', 'abha_linking', 'data_sharing', 'break_glass');--> statement-breakpoint
CREATE TYPE "public"."contact_kind" AS ENUM('mobile', 'alternate_mobile', 'email');--> statement-breakpoint
CREATE TYPE "public"."document_kind" AS ENUM('medical_report', 'lab_report', 'prescription', 'imaging', 'insurance', 'identity', 'profile_photo', 'other');--> statement-breakpoint
CREATE TYPE "public"."family_relationship" AS ENUM('spouse', 'father', 'mother', 'son', 'daughter', 'sibling', 'other');--> statement-breakpoint
CREATE TYPE "public"."gender" AS ENUM('female', 'male', 'other', 'undisclosed');--> statement-breakpoint
CREATE TYPE "public"."identifier_type" AS ENUM('abha_id', 'abha_address', 'passport', 'national_id', 'previous_record');--> statement-breakpoint
CREATE TYPE "public"."link_method" AS ENUM('registration', 'otp', 'document_attested', 'merge');--> statement-breakpoint
CREATE TYPE "public"."link_status" AS ENUM('active', 'inactive');--> statement-breakpoint
CREATE TYPE "public"."otp_purpose" AS ENUM('self_registration', 'staff_registration', 'patient_link');--> statement-breakpoint
CREATE TYPE "public"."patient_status" AS ENUM('active', 'inactive', 'merged');--> statement-breakpoint
CREATE TYPE "public"."representation" AS ENUM('none', 'guardian', 'authorized_representative');--> statement-breakpoint
ALTER TYPE "public"."member_role" ADD VALUE 'receptionist' BEFORE 'lab_technician';--> statement-breakpoint
CREATE TABLE "counters" (
	"scope" text PRIMARY KEY NOT NULL,
	"last_value" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "otp_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purpose" "otp_purpose" NOT NULL,
	"mobile" text NOT NULL,
	"patient_id" uuid,
	"requested_by_user_id" uuid,
	"organization_id" uuid,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patient_access_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"patient_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"actor_organization_id" uuid,
	"actor_role" "member_role",
	"action" text NOT NULL,
	"basis" "access_basis",
	"outcome" "access_outcome" NOT NULL,
	"alert" boolean DEFAULT false NOT NULL,
	"request_id" text,
	"ip_address" text,
	"metadata" jsonb
);
--> statement-breakpoint
CREATE TABLE "patient_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"kind" "address_kind" DEFAULT 'home' NOT NULL,
	"line1" text NOT NULL,
	"line2" text,
	"city" text NOT NULL,
	"district" text NOT NULL,
	"state" text NOT NULL,
	"country" text NOT NULL,
	"postal_code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_addresses_patient_kind_unique" UNIQUE("patient_id","kind"),
	CONSTRAINT "patient_addresses_country_iso2" CHECK ("patient_addresses"."country" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "patient_care_relationships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"provider_user_id" uuid NOT NULL,
	"basis" "care_basis" NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patient_clinical_profiles" (
	"patient_id" uuid PRIMARY KEY NOT NULL,
	"allergies" text[] DEFAULT '{}' NOT NULL,
	"conditions" text[] DEFAULT '{}' NOT NULL,
	"chronic_diseases" text[] DEFAULT '{}' NOT NULL,
	"current_medications" text[] DEFAULT '{}' NOT NULL,
	"previous_surgeries" text[] DEFAULT '{}' NOT NULL,
	"family_history" text[] DEFAULT '{}' NOT NULL,
	"smoking_status" text,
	"alcohol_use" text,
	"accessibility_needs" text,
	"pregnancy_status" text,
	"updated_by" uuid,
	"updated_by_organization_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patient_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"purpose" "consent_purpose" NOT NULL,
	"grantee_organization_id" uuid,
	"grantee_user_id" uuid,
	"scope" text[] DEFAULT '{}' NOT NULL,
	"source_organization_id" uuid,
	"notice_version" text,
	"justification" text,
	"method" "consent_method" NOT NULL,
	"granted_by_user_id" uuid,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_consents_expiry_order" CHECK ("patient_consents"."expires_at" is null or "patient_consents"."expires_at" > "patient_consents"."granted_at"),
	CONSTRAINT "patient_consents_break_glass_shape" CHECK ("patient_consents"."purpose" <> 'break_glass' or ("patient_consents"."justification" is not null and "patient_consents"."grantee_user_id" is not null and "patient_consents"."grantee_organization_id" is not null and "patient_consents"."expires_at" is not null)),
	CONSTRAINT "patient_consents_data_sharing_shape" CHECK ("patient_consents"."purpose" <> 'data_sharing' or ("patient_consents"."grantee_organization_id" is not null and "patient_consents"."expires_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "patient_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"kind" "contact_kind" NOT NULL,
	"value" text NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_contacts_patient_kind_unique" UNIQUE("patient_id","kind"),
	CONSTRAINT "patient_contacts_mobile_e164" CHECK ("patient_contacts"."kind" = 'email' or "patient_contacts"."value" ~ '^[+][1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "patient_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"origin_organization_id" uuid,
	"uploaded_by_user_id" uuid NOT NULL,
	"kind" "document_kind" NOT NULL,
	"title" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_key" text NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "patient_documents_storageKey_unique" UNIQUE("storage_key"),
	CONSTRAINT "patient_documents_size_positive" CHECK ("patient_documents"."size_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "patient_emergency_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"relationship" text NOT NULL,
	"is_primary" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_emergency_phone_e164" CHECK ("patient_emergency_contacts"."phone" ~ '^[+][1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "patient_family_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_patient_id" uuid NOT NULL,
	"member_patient_id" uuid NOT NULL,
	"relationship" "family_relationship" NOT NULL,
	"representation" "representation" NOT NULL,
	"authorization_attested_at" timestamp with time zone,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_family_not_self" CHECK ("patient_family_members"."owner_patient_id" <> "patient_family_members"."member_patient_id")
);
--> statement-breakpoint
CREATE TABLE "patient_identifiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"type" "identifier_type" NOT NULL,
	"issuer" text DEFAULT '' NOT NULL,
	"value" text NOT NULL,
	"value_normalized" text NOT NULL,
	"verified_at" timestamp with time zone,
	"consent_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "patient_identifiers_not_aadhaar_shape" CHECK ("patient_identifiers"."type" = 'abha_id' or "patient_identifiers"."value_normalized" !~ '^[0-9]{12}$')
);
--> statement-breakpoint
CREATE TABLE "patient_merge_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"survivor_patient_id" uuid NOT NULL,
	"merged_patient_id" uuid NOT NULL,
	"merged_by_user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"moved" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patient_organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"mrn" text NOT NULL,
	"status" "link_status" DEFAULT 'active' NOT NULL,
	"link_method" "link_method" NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_visit_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_organizations_patient_org_unique" UNIQUE("patient_id","organization_id"),
	CONSTRAINT "patient_organizations_org_mrn_unique" UNIQUE("organization_id","mrn")
);
--> statement-breakpoint
CREATE TABLE "patients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_code" text NOT NULL,
	"status" "patient_status" DEFAULT 'active' NOT NULL,
	"merged_into_patient_id" uuid,
	"user_id" uuid,
	"first_name" text NOT NULL,
	"middle_name" text,
	"last_name" text NOT NULL,
	"full_name" text NOT NULL,
	"date_of_birth" date NOT NULL,
	"gender" "gender" NOT NULL,
	"blood_group" "blood_group",
	"preferred_language" text DEFAULT 'en' NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patients_patientCode_unique" UNIQUE("patient_code"),
	CONSTRAINT "patients_userId_unique" UNIQUE("user_id"),
	CONSTRAINT "patients_code_format" CHECK ("patients"."patient_code" ~ '^PAT-[0-9]{4}-[0-9]{6,}$'),
	CONSTRAINT "patients_merge_target" CHECK ("patients"."status" <> 'merged' or "patients"."merged_into_patient_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "otp_challenges" ADD CONSTRAINT "otp_challenges_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "otp_challenges" ADD CONSTRAINT "otp_challenges_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "otp_challenges" ADD CONSTRAINT "otp_challenges_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_access_logs" ADD CONSTRAINT "patient_access_logs_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_access_logs" ADD CONSTRAINT "patient_access_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_access_logs" ADD CONSTRAINT "patient_access_logs_actor_organization_id_organizations_id_fk" FOREIGN KEY ("actor_organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_addresses" ADD CONSTRAINT "patient_addresses_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_care_relationships" ADD CONSTRAINT "patient_care_relationships_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_care_relationships" ADD CONSTRAINT "patient_care_relationships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_care_relationships" ADD CONSTRAINT "patient_care_relationships_provider_user_id_users_id_fk" FOREIGN KEY ("provider_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_care_relationships" ADD CONSTRAINT "patient_care_relationships_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_clinical_profiles" ADD CONSTRAINT "patient_clinical_profiles_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_clinical_profiles" ADD CONSTRAINT "patient_clinical_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_clinical_profiles" ADD CONSTRAINT "patient_clinical_profiles_updated_by_organization_id_organizations_id_fk" FOREIGN KEY ("updated_by_organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_grantee_organization_id_organizations_id_fk" FOREIGN KEY ("grantee_organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_grantee_user_id_users_id_fk" FOREIGN KEY ("grantee_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_source_organization_id_organizations_id_fk" FOREIGN KEY ("source_organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_contacts" ADD CONSTRAINT "patient_contacts_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_origin_organization_id_organizations_id_fk" FOREIGN KEY ("origin_organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_documents" ADD CONSTRAINT "patient_documents_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_emergency_contacts" ADD CONSTRAINT "patient_emergency_contacts_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_family_members" ADD CONSTRAINT "patient_family_members_owner_patient_id_patients_id_fk" FOREIGN KEY ("owner_patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_family_members" ADD CONSTRAINT "patient_family_members_member_patient_id_patients_id_fk" FOREIGN KEY ("member_patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_family_members" ADD CONSTRAINT "patient_family_members_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_identifiers" ADD CONSTRAINT "patient_identifiers_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_identifiers" ADD CONSTRAINT "patient_identifiers_consent_id_patient_consents_id_fk" FOREIGN KEY ("consent_id") REFERENCES "public"."patient_consents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_identifiers" ADD CONSTRAINT "patient_identifiers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_identifiers" ADD CONSTRAINT "patient_identifiers_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_history" ADD CONSTRAINT "patient_merge_history_survivor_patient_id_patients_id_fk" FOREIGN KEY ("survivor_patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_history" ADD CONSTRAINT "patient_merge_history_merged_patient_id_patients_id_fk" FOREIGN KEY ("merged_patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_history" ADD CONSTRAINT "patient_merge_history_merged_by_user_id_users_id_fk" FOREIGN KEY ("merged_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_organizations" ADD CONSTRAINT "patient_organizations_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_organizations" ADD CONSTRAINT "patient_organizations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_organizations" ADD CONSTRAINT "patient_organizations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_organizations" ADD CONSTRAINT "patient_organizations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_merged_into_patient_id_patients_id_fk" FOREIGN KEY ("merged_into_patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "otp_challenges_mobile_idx" ON "otp_challenges" USING btree ("mobile","created_at");--> statement-breakpoint
CREATE INDEX "patient_access_logs_patient_idx" ON "patient_access_logs" USING btree ("patient_id","occurred_at");--> statement-breakpoint
CREATE INDEX "patient_access_logs_actor_idx" ON "patient_access_logs" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "patient_access_logs_alert_idx" ON "patient_access_logs" USING btree ("alert","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "patient_care_active_idx" ON "patient_care_relationships" USING btree ("patient_id","organization_id","provider_user_id") WHERE "patient_care_relationships"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "patient_care_provider_idx" ON "patient_care_relationships" USING btree ("provider_user_id","organization_id");--> statement-breakpoint
CREATE INDEX "patient_consents_patient_idx" ON "patient_consents" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "patient_consents_grantee_idx" ON "patient_consents" USING btree ("grantee_organization_id","patient_id");--> statement-breakpoint
CREATE INDEX "patient_contacts_lookup_idx" ON "patient_contacts" USING btree ("kind","value");--> statement-breakpoint
CREATE INDEX "patient_documents_patient_idx" ON "patient_documents" USING btree ("patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "patient_emergency_primary_idx" ON "patient_emergency_contacts" USING btree ("patient_id") WHERE "patient_emergency_contacts"."is_primary";--> statement-breakpoint
CREATE UNIQUE INDEX "patient_family_active_idx" ON "patient_family_members" USING btree ("owner_patient_id","member_patient_id") WHERE "patient_family_members"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "patient_family_member_idx" ON "patient_family_members" USING btree ("member_patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "patient_identifiers_unique_idx" ON "patient_identifiers" USING btree ("type","issuer","value_normalized") WHERE "patient_identifiers"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "patient_identifiers_patient_idx" ON "patient_identifiers" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "patient_organizations_org_registered_idx" ON "patient_organizations" USING btree ("organization_id","registered_at");--> statement-breakpoint
CREATE INDEX "patients_dob_idx" ON "patients" USING btree ("date_of_birth");--> statement-breakpoint
CREATE INDEX "patients_full_name_idx" ON "patients" USING btree ("full_name");