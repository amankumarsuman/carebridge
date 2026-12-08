# Architecture

## Shape

```
 5 portals (React SPAs, shared design system) ──HTTPS──▶ API (Fastify, TypeScript) ──▶ PostgreSQL
 patient · clinic · lab · pharmacy · admin               │                              (migrations: Drizzle)
                                                         ├─▶ FileStorage    (local disk now; object storage later)
                                                         ├─▶ SmsGateway     (console · webhook)
                                                         └─▶ MalwareScanner (none · clamd)
```

- **Monorepo** (npm workspaces): `apps/api`, five `apps/*-portal`, and shared `packages`: `contracts` (types, Zod schemas, permissions, API routes), `i18n`, `ui` (design system), `portal-kit` (auth, API client, shell), `patient-ui` (patient screens), `demo-data` (fictional only).
- **One contract**: the server registers handlers from `apiRoutes` and parses responses with the same schemas; the browser client validates responses too.

## Authentication architecture

```
 method (proves identity)                 session (identical for every method)
 ├─ password  POST /auth/login     ┐
 ├─ mobile OTP POST /auth/otp/*    ├──▶  startSession(user, portal) ─▶ access JWT (15 min, memory only)
 └─ (future: SSO, ABDM)            ┘                                  refresh token (rotating, httpOnly cookie)
```

- Access token: signed, short-lived, held in memory. Refresh token: opaque, hashed at rest, rotated, reuse revokes the family. Logout revokes server-side.
- Every request re-reads memberships from the database, so role or status changes apply immediately.
- OTP login is **off by default**. A challenge is bound to a purpose, a number, an expiry and an attempt counter, and the code is stored as an HMAC. Production needs a real gateway.
- `GET /auth/methods` lets a portal show only what the server accepts.

## Authorization architecture

Role permission in the active organization → record-level access resolver → origin consent → audit. Details in `patient-management/RBAC.md`. Super admins hold platform permissions only.

## Data integrity (database level, independent of application code)

Immutable Patient ID and row id (trigger), patients never deleted (trigger), append-only access log and merge history (triggers), unique MRN per organization, unique active identifiers, Aadhaar-shaped values rejected, requester ≠ approver on merge requests, break-glass and sharing rows must carry reason and expiry.

## Configuration guards

Production start fails on: embedded database, placeholder secrets, console SMS, no malware scanner, demo seeding, empty CORS list, OTP login without a gateway.

## Localization

Typed English source catalogue. Complete catalogues: English, Spanish, Arabic. Core catalogues for 13 Indian languages with automatic English fallback. Layout uses logical properties, so right-to-left (Arabic, Urdu) needs no overrides.

## Deployment (target)

Reverse proxy (Caddy) with automatic HTTPS → static portals + API container → PostgreSQL (private network) + ClamAV (private network). Portals and API on subdomains of one domain (the refresh cookie is `SameSite=Strict`). Files: `docker/Dockerfile.api`, `docker/Dockerfile.web`, `docker-compose.prod.yml`, `docker/Caddyfile` (**written but not yet verified**: no Docker in the build environment).

## Extension points

`SmsGateway`, `MalwareScanner`, `FileStorage`, additional locale catalogues, additional login methods, additional record origins (EHR, LIS, pharmacy) through the same resolver and consent check.
