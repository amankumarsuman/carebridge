# Patient Management API (revision 2 changes)

The full contract is code: `packages/contracts/src/routes.ts` and `patients.ts`. Revision 1 endpoints are unchanged unless listed here. All paths are under `/api/v1`. Errors use `{ error: { code, message, requestId, details? } }`.

## Authentication

| Method + path            | Auth   | Notes                                                                                                                                                  |
| ------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /auth/methods`      | public | `{ password: true, otp: boolean }`. OTP is `false` unless `OTP_LOGIN_ENABLED=true`                                                                     |
| `POST /auth/otp/request` | public | body `{ mobile, portal: "patient" }` → `{ challengeId, expiresInSeconds }`. Same answer whether or not an account exists. 404 if OTP login is disabled |
| `POST /auth/otp/verify`  | public | body `{ challengeId, code, portal }` → Session (+ refresh cookie). Generic failure for wrong code, unknown or ambiguous number                         |

## Emergency access

| Method + path                    | Change                                                                                                                                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /patients/:id/break-glass` | body `{ justification, password? }`. `password` is **required** when this user already had emergency access to this patient in the last 24 h. Wrong password → 403 and an alerted audit entry. Grant lasts 60 minutes |

## Merge workflow (replaces `POST /platform/patients/merge`)

| Method + path                                 | Permission                | Notes                                                                                                          |
| --------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET  /platform/merge-requests?status=&page=` | `platform:patients:merge` | pending/approved/rejected/cancelled; includes minimal patient info                                             |
| `POST /platform/merge-requests`               | `platform:patients:merge` | `{ kind: "merge", survivorPatientId, duplicatePatientId, reason }` or `{ kind: "unmerge", historyId, reason }` |
| `POST /platform/merge-requests/:id/approve`   | `platform:patients:merge` | approver must differ from requester (403 otherwise). Executes in one transaction                               |
| `POST /platform/merge-requests/:id/reject`    | `platform:patients:merge` | `{ note }`                                                                                                     |
| `POST /platform/merge-requests/:id/cancel`    | requester                 | only while pending                                                                                             |
| `GET  /platform/merge-history`                | `platform:audit:read`     | snapshots and reversals (no clinical content)                                                                  |

## Family: adults

| Method + path                                                 | Notes                                                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `POST /patients/:id/family-invitations`                       | manager (self) invites an adult: `{ inviteePatientCode, inviteeDateOfBirth, relationship }`. Always `{ ok: true }` |
| `GET  /patients/:id/family-invitations`                       | `{ outgoing, incoming }` for this patient                                                                          |
| `POST /patients/:id/family-invitations/:invitationId/respond` | invitee only: `{ decision: "accept" \| "decline" }`                                                                |
| `POST /patients/:id/family-invitations/:invitationId/cancel`  | inviter, while pending                                                                                             |
| `GET  /patients/:id/representatives`                          | people who manage this patient (self only)                                                                         |
| `POST /patients/:id/representatives/:linkId/revoke`           | the managed adult revokes immediately                                                                              |
| `POST /patients/:id/family`                                   | **minors only** (guardian). Adults get 400 with "invite instead"                                                   |

## Documents

| Method + path                                              | Change                                                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `GET /patients/:id/documents`                              | each item now has `updatedAt` and `scanStatus` (`clean` / `unscanned`)                     |
| `POST /patients/:id/documents`                             | malware-scanned before storage. Infected → 400 (audited). Scanner down in production → 503 |
| `PATCH /patients/:id/documents/:docId`                     | `{ title?, kind?, expectedUpdatedAt }`. Stale → 409                                        |
| `DELETE /patients/:id/documents/:docId?expectedUpdatedAt=` | required. Stale → 409                                                                      |

## Configuration (new)

`OTP_LOGIN_ENABLED`, `SMS_PROVIDER=console|none|webhook` (+ `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN`), `MALWARE_SCANNER=none|clamav` (+ `CLAMAV_HOST`, `CLAMAV_PORT`). Production refuses: console SMS, `MALWARE_SCANNER=none`, OTP login without the webhook gateway.
