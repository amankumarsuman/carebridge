# Migration plan for the approved decisions

Nothing in this change set deletes, rewrites or resets existing data. Every database change is additive and runs through the normal migration runner (`npm run db:migrate`, or `AUTO_MIGRATE=true`). **No `.data` reset is needed** (the earlier reset advice applied only to the one-time move of patient accounts to the platform organization).

## Changes and their impact

| #   | Migration step                                                                                                    | Type                             | Impact on existing data                                                                                                                                                          | Lock / risk                                             |
| --- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1   | `ALTER TYPE otp_purpose ADD VALUE 'login'`                                                                        | additive enum value              | none                                                                                                                                                                             | instant                                                 |
| 2   | `patient_documents`: add `scan_status` (default `'unscanned'`), `updated_at` (default `now()`), `updated_by`      | additive columns with defaults   | existing rows become `unscanned` and keep their file. They stay readable; an admin job can re-scan them later                                                                    | brief table lock on a small table                       |
| 3   | `patient_family_members`: add `authorized_by_member_at`, `revoked_by`                                             | additive nullable columns        | existing active links are **kept**. Guardian links are unaffected. Any adult link created under the old "attestation" rule stops granting access until the adult accepts (see 7) | none                                                    |
| 4   | New table `patient_family_invitations`                                                                            | new table                        | none                                                                                                                                                                             | none                                                    |
| 5   | New table `patient_merge_requests`                                                                                | new table                        | none                                                                                                                                                                             | none                                                    |
| 6   | `patient_merge_history`: add `kind` (default `'merge'`), `manifest` (nullable), `reverses_id` (nullable)          | additive columns                 | old rows stay valid. Merges made before this change have no manifest, so they cannot be reversed automatically (see Recovery)                                                    | none. Append-only trigger is untouched                  |
| 7   | Resolver rule: an adult `authorized_representative` link grants access only when `authorized_by_member_at` is set | behaviour change, no data change | access is _suspended_, not deleted, for legacy adult links. Reversible by the adult accepting an invitation                                                                      | verify with `SELECT count(*) …` below before deploying  |
| 8   | Break-glass window 4 h → 1 h                                                                                      | code change                      | the resolver also caps grants already issued: `granted_at + 1 hour` must be in the future. Old rows are untouched                                                                | none                                                    |
| 9   | Remove direct `POST /platform/patients/merge`; add approval-based requests                                        | API change                       | none in the database. Any client using the old route must switch                                                                                                                 | coordinate with admin portal release (shipped together) |

## Safe deployment procedure

1. **Back up first.** `pg_dump --format=custom` of the database, and a copy of the uploads volume. Restore-test the dump on a scratch database.
2. **Pre-check** (read-only):
   ```sql
   -- adult links whose access will be suspended until the adult accepts
   SELECT count(*) FROM patient_family_members f
   JOIN patients m ON m.id = f.member_patient_id
   WHERE f.ended_at IS NULL AND f.representation = 'authorized_representative'
     AND m.date_of_birth <= (current_date - interval '18 years');
   -- unreversible historical merges
   SELECT count(*) FROM patient_merge_history;
   ```
   Tell affected account holders before deploying if the first count is non-zero.
3. **Deploy API with `AUTO_MIGRATE=false`**, run `npm run db:migrate` once, check `\d patient_documents`, then start the API.
4. **Smoke test** (`npm run smoke`) and the security suite against staging.
5. **Roll forward, not back.** Drizzle has no automatic down migrations. If a problem appears, redeploy the previous API build: the old code ignores the new columns and tables, so it still works. Manual reversal SQL (only if ever needed, and only after a backup):
   ```sql
   ALTER TABLE patient_documents DROP COLUMN scan_status, DROP COLUMN updated_at, DROP COLUMN updated_by;
   ALTER TABLE patient_family_members DROP COLUMN authorized_by_member_at, DROP COLUMN revoked_by;
   ALTER TABLE patient_merge_history DROP COLUMN kind, DROP COLUMN manifest, DROP COLUMN reverses_id;
   DROP TABLE patient_family_invitations, patient_merge_requests;
   -- enum values cannot be dropped; leaving 'login' unused is harmless
   ```
   Dropping `patient_merge_history` columns is only safe if no unmerge has been executed.

## Local development

`AUTO_MIGRATE=true` applies all of this to an existing `.data/pglite` database in place. Demo data is not re-seeded over existing rows. A second demo super admin (`admin2@…`) is added by the idempotent seed so two-person merge approval can be tried locally.

## Recovery from an incorrect merge

See `SPEC.md` section 7. Merges made from this release on store a **manifest** (the exact rows that moved), which is what makes a controlled reversal possible. There is no hard "undo": reversal is a second two-person approved request that moves back only what still belongs to the surviving record and reports anything created since.
