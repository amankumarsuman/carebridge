# Data governance: retention, deletion, residency

**Status: draft for legal review. Nothing here is legal advice and none of it is decided.** Production use with real patients is blocked until a qualified person signs this off.

## What the system does today (engineering defaults)

| Topic            | Behaviour                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Deletion         | Patients are never deleted. They become `inactive` or `merged`. Documents are soft-removed (bytes kept). Audit and merge history are append-only |
| Consent          | Time-limited (max 24 months), revocable, records the privacy-notice version accepted                                                             |
| Aadhaar          | Never collected                                                                                                                                  |
| Location of data | Wherever the database, upload store and backups are hosted. No region is enforced by the code                                                    |
| Logs             | Structured, redacted. They contain request ids and masked mobile numbers, never clinical content                                                 |

## Questions that need an answer before launch

1. **Applicable law and role.** DPDP Act 2023 and rules, the IT Act and SPDI rules, ABDM/NHA policies, state clinical-establishment rules, and any contract terms. Is each clinic a data fiduciary and the platform a processor, or joint?
2. **Retention periods.** Minimum retention for clinical records, adult and minor (age at which minor records change status), audit logs, consent records, uploaded documents, OTP and login logs.
3. **Erasure and correction requests.** What may be erased when law requires retention? Procedure and deadline. How a request is verified. How the soft-delete and merge history interact with erasure.
4. **Residency.** Must data stay in India? Where do the database, uploads, backups, logs and the SMS provider's processing sit? Cross-border restrictions for support access.
5. **Minors and guardians.** Consent age, guardian authority, what happens at 18.
6. **Breach response.** Notification duty, timelines, who is notified, and what the audit trail must show.
7. **Emergency access.** Is the break-glass model and the 1-hour window acceptable? Who reviews alerts and how fast?
8. **Translations.** Who certifies the translated privacy notice and consent text in each language?
9. **Third parties.** SMS gateway, hosting, malware scanner, backup storage: data-processing agreements.

## Engineering follow-ups once decided

Retention jobs (archive, never silent delete), an erasure/anonymization workflow with approvals, region pinning in deployment, backup expiry, a versioned privacy-notice store per language.
