-- Integrity rules that must hold no matter which code path touches the data.

-- 1. The platform Patient Healthcare ID and the row id can never change.
CREATE FUNCTION forbid_patient_identity_change() RETURNS trigger AS $$
BEGIN
  IF NEW.patient_code IS DISTINCT FROM OLD.patient_code OR NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'patients.patient_code and patients.id are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER patients_identity_immutable
  BEFORE UPDATE ON patients
  FOR EACH ROW EXECUTE FUNCTION forbid_patient_identity_change();--> statement-breakpoint

-- 2. Audit tables are append-only.
CREATE FUNCTION forbid_row_modification() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER patient_access_logs_append_only
  BEFORE UPDATE OR DELETE ON patient_access_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_row_modification();--> statement-breakpoint

CREATE TRIGGER patient_merge_history_append_only
  BEFORE UPDATE OR DELETE ON patient_merge_history
  FOR EACH ROW EXECUTE FUNCTION forbid_row_modification();--> statement-breakpoint

-- 3. Healthcare records are deactivated or merged, never deleted.
CREATE TRIGGER patients_no_delete
  BEFORE DELETE ON patients
  FOR EACH ROW EXECUTE FUNCTION forbid_row_modification();

--> statement-breakpoint
-- 4. Reference data: the platform organization owns patient accounts and the super admin role.
-- This is required in every environment, so it lives in a migration and not in the demo seed.
INSERT INTO organizations (type, name, slug)
VALUES ('platform', 'CareBridge Platform', 'carebridge-platform')
ON CONFLICT (slug) DO NOTHING;