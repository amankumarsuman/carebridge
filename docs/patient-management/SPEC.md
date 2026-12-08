# Patient Management: specification (revision 2)

Source of truth: the confirmed Patient Management requirements plus the approvals recorded below. Related documents: [`RBAC.md`](RBAC.md), [`API.md`](API.md), [`MIGRATION_PLAN.md`](MIGRATION_PLAN.md), [`TEST_PLAN.md`](TEST_PLAN.md), [`../ARCHITECTURE.md`](../ARCHITECTURE.md), [`../legal/DATA_GOVERNANCE.md`](../legal/DATA_GOVERNANCE.md).

## 0. Decisions

### Approved (revision 2)

| #   | Topic                    | Decision                                                                                                                                                                                                                       |
| --- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Design system            | Keep the existing design system. No Tailwind or shadcn/ui now. All five portals share components and tokens.                                                                                                                 |
| 2   | Patient accounts         | Belong to the **platform** organization. One permanent global Patient ID, separate organization MRNs.                                                                                                                         |
| 3   | Receptionist             | Kept, restricted. May register and search patients, manage demographics and assist with appointments. Never sees medical history, consultations, diagnoses, prescriptions, laboratory reports or documents.                  |
| 4   | Clinical access          | Needs an **active care relationship** plus authorization. An appointment alone never grants it. Every clinical read is checked server-side and audited.                                                                       |
| 5   | Login                    | Email + password for now. The architecture supports **mobile OTP as the primary patient method** (section 6). It stays off until a real SMS provider is configured and tested.                                               |
| 6   | Break-glass              | Default **1 hour**, documented reason, read-only, audited, administrator alert. More time needs **explicit reauthorization** (password re-entry and a new reason).                                                            |
| 7   | Merging                  | **Two-person approval**: one super admin requests, a different super admin approves. Complete snapshot and audit history. Controlled reversal (section 7).                                                                    |
| 8   | Adult family members     | An adult must **invite-accept** a representative and can revoke at any time. Guardianship of minors is a separate workflow.                                                                                                   |

### Still open (needs a human decision)

| Topic                         | Current behaviour                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Claim-my-record flow          | A self-registering patient who matches a clinic-created record is blocked with a neutral message.                          |
| Revoking guardianship         | Guardianship of a minor ends only through an administrator-assisted process; the minor cannot end it.                      |
| Retention, deletion, residency | Not decided. See `legal/DATA_GOVERNANCE.md`. **Blocks production.**                                                       |
| Scheduled language catalogues | UI catalogues exist for the languages listed in section 9; other languages fall back to English until translated.        |

## 1. Scope (MVP)

Registration (staff and self), permanent Patient ID, demographics, identifiers (ABHA optional, Aadhaar never), organization MRNs, search and list, 11-tab record, family members, consents, documents, duplicate detection, access audit, merge workflow. Out of scope: appointments, consultations, diagnoses, prescriptions, lab reports, ABDM, AI.

## 2. Data model

New in revision 2 (all additive, see `MIGRATION_PLAN.md`):

| Table / column                                        | Purpose                                                                                                    |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `patient_merge_requests`                              | request → approve / reject / cancel, kind `merge` or `unmerge`, requester ≠ approver enforced              |
| `patient_merge_history.manifest`, `.kind`, `.reverses_id` | exact rows moved by a merge; reversals recorded as new rows (history stays append-only)                |
| `patient_family_invitations`                          | adult-consent workflow: pending → accepted / declined / cancelled / expired                                |
| `patient_family_members.authorized_by_member_at`      | when the adult accepted; required for adult representatives to have access                                 |
| `patient_documents.scan_status`, `.updated_at`        | malware scan result; optimistic-concurrency token for edits and removal                                    |
| `otp_purpose = 'login'`                               | OTP sign-in challenges                                                                                     |

## 3. Access model

Unchanged resolver (`resolvePatientAccess`), tightened:

- **Clinical access** = active care relationship in the active organization **and** the role's clinical permission. An appointment never creates one.
- **Break-glass** = at most **60 minutes** from `granted_at`, enforced at read time (also for older rows), read-only.
- **Adult representative** = invitation accepted by the adult (`authorized_by_member_at`), not revoked. Guardians of minors keep the existing rule.
- Everything else is as in `RBAC.md`.

## 4. Break-glass

1. Physician (with `patient:break_glass`) gives a reason of at least 20 characters. Access: read-only, 60 minutes, alert raised for administrators, entry visible in the patient's access history.
2. A second request for the same patient within 24 hours is an **extension**: it also needs the physician's current password (reauthorization) and a new reason. Wrong password: no access and a failed, alerted audit entry.
3. Access never converts to write access, and never creates an organization association or care relationship.

## 5. Registration, duplicates, linking

Unchanged from revision 1 (see `API.md`). Adults cannot be added by a manager directly any more.

## 6. Authentication architecture (OTP-ready)

- Methods are separate from sessions. A method proves identity and then calls one `startSession(user, portal)` path, so sessions, refresh rotation, revocation and audit are identical whatever the method.
- **Password** (today): `POST /auth/login`.
- **Mobile OTP** (built, **disabled by default**): `POST /auth/otp/request`, `POST /auth/otp/verify`. Enabled only with `OTP_LOGIN_ENABLED=true`. In production the API refuses to start with it unless a real SMS gateway is configured. The request endpoint never reveals whether a number has an account; ambiguous numbers (shared by several accounts) are refused and fall back to password.
- `GET /auth/methods` tells the portals which methods to show.
- SMS delivery sits behind `SmsGateway`. `console` (development) and `webhook` (generic HTTP provider adapter, **not yet verified against a real provider**) exist. **No OTP in production until a provider is configured and tested** (blocker).

## 7. Merge: two-person approval and recovery

1. **Request.** Super admin A submits survivor, duplicate and a reason (≥ 20 characters). Nothing changes.
2. **Approve.** Super admin B (a different user) reviews the request and approves. The merge then runs in one transaction and records a **snapshot** plus a **manifest** of every row moved. A may not approve their own request; the database enforces `requested_by <> decided_by`.
3. **Reject / cancel.** B can reject with a note; A can cancel while pending.
4. **Recovery (unmerge).** If a merge was wrong, an admin files an *unmerge request* against the history row. A second admin approves. Execution moves back only the manifest rows that still belong to the survivor, reactivates the merged record (its Patient ID never changed), returns the sign-in account if it moved, and reports anything created after the merge (those stay with the survivor and need manual review). Merges made before this release have no manifest and need an engineering-assisted restore from backup.
5. Merge and unmerge are written to the append-only history and to both patients' access trails.

## 8. Adult family members

1. The manager (a patient with an account) enters the adult's **Patient ID and date of birth** and the relationship. The server always answers "invitation sent" (no way to learn whether a record exists).
2. If both match an adult with a sign-in account, the adult sees a pending invitation in their own record. It expires after 14 days.
3. **Accept** creates the representative link (`authorized_representative`, `authorized_by_member_at` set). **Decline** or **cancel** ends it.
4. The adult can **revoke** any representative at any time. Revocation takes effect immediately and is audited.
5. Minors: unchanged guardian workflow. Managers cannot add an adult directly.

## 9. Languages

UI catalogues: English, Spanish, Arabic (complete), plus **Hindi, Bengali, Telugu, Marathi, Tamil, Gujarati, Kannada, Malayalam, Punjabi, Odia, Assamese, Urdu, Maithili** (core set; remaining strings fall back to English). A patient's **preferred language** can be any of the 22 scheduled languages. All new catalogues are machine-assisted and **must be reviewed by qualified translators before launch**, especially consent and privacy wording. Urdu is right-to-left.

## 10. Malware scanning, document concurrency

- Uploads are scanned by `MalwareScanner` before storage. `clamav` (clamd over TCP) and `none` exist. Production requires `clamav` and **fails closed** if the scanner is unreachable. Infected files are rejected and audited.
- Editing or removing a document needs the `updatedAt` the caller last saw; a mismatch returns 409.

## 11. Production readiness

Tracked in `PRODUCTION_READINESS.md` (and summarized in the completion report). Not production-ready until all items are closed.

## 12. Risks (revision 2 additions)

| Risk                                          | Mitigation                                                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A single insider merges identities            | Two-person approval enforced in code and in the database                                              |
| Stolen session extends emergency access       | Extension needs the password again and raises another alert                                           |
| Invitation used to probe who is registered    | Always the same response; invitee matched only on ID + date of birth                                  |
| Malicious upload                              | Allow-list, magic-byte check, clamd scan, fail closed in production, forced download                  |
| OTP abuse and SIM-swap                        | Off by default; per-route and per-number limits; hashed codes; refuses ambiguous numbers              |
| Poor translations in clinical or legal text   | Core UI only; fallback to English; professional review required before launch                         |
