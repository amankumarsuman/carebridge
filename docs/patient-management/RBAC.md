# RBAC and access rules for patient data

Permissions live in `packages/contracts/src/permissions.ts` and are the only source for both server and UI. The UI hides what a role cannot do, but **only the server decides**.

## Layers (all must pass)

1. **Authentication**: valid access token, live session, active account, membership valid for the portal.
2. **Role permission** in the **active organization** (`can(subject, permission, organizationId)`). Roles never carry across organizations.
3. **Record-level access** (`resolvePatientAccess`): self, representative, organization association, care relationship, break-glass.
4. **Origin consent**: records written by another organization need the patient's active consent.
5. **Audit**: the outcome (allowed or denied) is appended to `patient_access_logs`.

A patient the caller cannot reach answers `404`, indistinguishable from one that does not exist.

## Roles

| Role                | Org type  | Portal    | Patient-related permissions                                                                                    |
| ------------------- | --------- | --------- | --------------------------------------------------------------------------------------------------------------- |
| patient             | platform  | patient   | `own_*` (record, profile, consent, family, documents, access history)                                           |
| physician           | clinic    | clinic    | search, register, read, write (demographics), link, **read_clinical**, **write_clinical**, **break_glass**       |
| clinic_admin        | clinic    | clinic    | search, register, read, write, link, **assign_provider**, org admin. **No** clinical permissions                |
| receptionist        | clinic    | clinic    | search, register, read, write (demographics), link, appointments. **No** clinical permissions                   |
| lab_technician/admin | laboratory | lab     | none yet (needs assigned orders)                                                                                |
| pharmacist/admin    | pharmacy  | pharmacy  | none yet (needs authorized prescriptions)                                                                       |
| super_admin         | platform  | admin     | platform patient list (minimal), status, **merge request/approve**, audit read. **No** clinical access          |

Merge permissions: `platform:patients:merge` (request, cancel, reject, approve). The **requester and approver must be different users**, enforced in code and by a database constraint.

## Receptionist: allowed and forbidden

| Allowed                                              | Forbidden (always 403/404)                                                             |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Register, search (exact lookup), list own org patients | Medical history, consultations, diagnoses, prescriptions, laboratory reports          |
| Edit demographics, link after verification           | Documents (list, download, upload)                                                     |
| View and manage appointments (module pending)        | Break-glass, care-team assignment, consents, family, access history of a patient       |

## Clinical access rule

`clinical = role has patient:read_clinical  AND  patient associated with the active organization  AND  active care relationship (this provider, this organization)`

- A care relationship is created by: the physician registering the patient; a physician linking after the **patient proved identity by OTP**; a clinic admin assigning a provider.
- **Appointments never create one.** When appointments exist they may *prompt* an assignment, but a person must still make it.
- Another organization's records additionally need an active, unexpired, in-scope consent naming the reader's organization.
- Break-glass is the only other route: 60 minutes, read-only.

## Break-glass

| Rule                | Value                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| Who                 | roles with `patient:break_glass` (physician)                                                    |
| Window              | 60 minutes from grant, enforced at read time                                                    |
| Reason              | required, at least 20 characters, stored and shown to the patient                              |
| Extension           | a new request for the same patient within 24 h needs password reauthorization and a new reason |
| Access              | read-only; no edit, no upload, no association, no relationship                                  |
| Alert               | every grant and failed reauthorization is flagged `alert` for administrators                    |

## Representatives

| Link                                   | Access                                                                                             |
| -------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Guardian of a minor                    | Full "self" level for the child while the link is active                                           |
| Authorized representative of an adult  | Only after the adult **accepted an invitation**; the adult can revoke at any time                  |
| Self                                   | Full, minus legal-identity edits (name, date of birth, gender need staff verification)             |

## Audit requirements

Every record view, clinical profile read or write, document list/download/upload/remove, consent change, link, break-glass, status change, merge and unmerge writes an entry with actor, organization, role, basis, outcome and request id. Entries never contain clinical content or field values. The table is append-only at the database.
