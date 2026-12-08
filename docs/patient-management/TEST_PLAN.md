# Test plan

| Layer           | Tool                              | Covers                                                                                                   |
| --------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Unit            | Vitest                            | permission map, duplicate scoring, identifier rules, i18n catalogues (keys, placeholders), UI components |
| API integration | Vitest + PGlite (real PostgreSQL) | every endpoint, database triggers and constraints, config guards                                         |
| Security matrix | Vitest + PGlite                   | role × endpoint × organization, IDOR, token abuse, SQL/LIKE injection, upload abuse, concurrency         |
| Component       | Vitest + Testing Library          | list, registration, record tabs, invitations, merge UI                                                   |
| End to end      | Playwright (Edge)                 | real UI against the real API: flows, responsive layouts at 375/768/1280, right-to-left                   |
| Smoke           | `npm run smoke`                   | the built server: migrations from the package, self-registration                                         |

## Decision → test mapping

| Decision              | Tests                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 3 Receptionist limits | matrix: receptionist gets 403/404 on clinical profile, documents, break-glass, consents, family, care-team assignment                            |
| 4 Clinical access     | physician without relationship → 404; relationship ended → 404; org-association alone → demographics only; every clinical read has an audit row  |
| 5 OTP architecture    | disabled by default (404); enabled path: wrong code, expiry, attempts, ambiguous number, unknown number gives identical answer; production guard |
| 6 Break-glass         | 60-minute cap (also for old rows), reason length, read-only, extension needs password, wrong password alerted, alert visible to admin            |
| 7 Merge               | requester cannot approve, DB rejects same user, reject/cancel, snapshot+manifest, unmerge restores, data created later is kept                   |
| 8 Adult family        | adult cannot be added directly, invitation oracle-free, accept/decline/expire/cancel, revoke removes access at once, legacy links suspended      |
| Malware               | clean file stored, EICAR rejected and audited, scanner down → 503 in production, fail-open only when `none` in development                       |
| Lost update           | stale document rename/remove → 409                                                                                                               |
| Languages             | all locales: valid keys, matching placeholders, fallback to English, direction metadata                                                          |
| Responsive            | patient list at 1280 shows the Actions column without sideways scrolling                                                                         |

## Not covered by automation (needs people)

Independent penetration test, professional translation review, real SMS provider test, load test, accessibility audit with assistive technology, Docker deployment on the target host.
