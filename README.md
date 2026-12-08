# CareBridge

Five portals (Patient, Physician, Laboratory, Pharmacy, Super Admin) on one API, one design system, one set of domain types and API contracts. This is the **foundation release**: authentication, authorization, shells and dashboards with demo data. Clinical business logic is not built yet.

## Layout

| Path                  | Purpose                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`            | Fastify + Zod + Drizzle API, PostgreSQL migrations in `apps/api/drizzle`                                                         |
| `apps/*-portal`       | Five thin Vite + React apps. Each defines only its navigation (`src/portal.config.ts`).                                          |
| `packages/contracts`  | Roles, permissions, `can()` check, Zod schemas, **API route contract** shared by server and browser                              |
| `packages/i18n`       | Typed translations (en, es, ar with RTL). A missing key in any locale fails the type check.                                      |
| `packages/ui`         | Design system: tokens, per-portal accent, components, responsive shell                                                           |
| `packages/portal-kit` | Auth provider, API client, layout, login and dashboard pages used by every portal                                                |
| `packages/demo-data`  | **Fictional data only.** Imported solely behind `VITE_DEMO_DATA=true` and by the dev seed. Never reachable in production builds. |

## Start (pick one)

Requires Node 22+.

```bash
npm install
```

**A. No Docker** (embedded Postgres via PGlite, development only)

```bash
npm run setup:pglite   # creates .env with random secrets, prints the demo password
npm run dev            # API + all five portals
```

**B. Docker** (real PostgreSQL 17)

```bash
npm run setup          # creates .env with random secrets
npm run docker:up
```

**Start one portal** (the API must be running): `npm run dev:api`, then one of `dev:patient`, `dev:physician`, `dev:laboratory`, `dev:pharmacy`, `dev:admin`.

| App         | URL                   |
| ----------- | --------------------- |
| API         | http://localhost:4000 |
| Patient     | http://localhost:5173 |
| Physician   | http://localhost:5174 |
| Laboratory  | http://localhost:5175 |
| Pharmacy    | http://localhost:5176 |
| Super Admin | http://localhost:5177 |

### Demo accounts

All share the password printed by `npm run setup` (also `DEMO_SEED_PASSWORD` in `.env`). Emails end in `@demo.carebridge.test`:

`patient@`, `physician@` (two clinics, to try organization switching), `clinic.admin@` (physician portal), `lab@`, `pharmacy@`, `admin@` and `admin2@` (two super admins: merges need both), `reception@` (restricted front desk), `northgate.admin@` (second clinic).

## Commands

| Command                      | What it does                                                                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                   | Unit and integration tests (API tests run against real Postgres via PGlite)                                                                                    |
| `npm run test:e2e`           | Browser tests: login flows, RTL, responsive layout at 375/768/1280. Uses installed Edge (`E2E_CHANNEL=chrome` to change). Screenshots go to `e2e/screenshots`. |
| `npm run typecheck` / `lint` | Strict TypeScript across all workspaces / ESLint                                                                                                               |
| `npm run check`              | typecheck + lint + test                                                                                                                                        |
| `npm run db:generate`        | Create a migration after editing `apps/api/src/db/schema.ts`                                                                                                   |
| `npm run db:migrate`         | Apply migrations (`AUTO_MIGRATE=true` does this on API start in dev)                                                                                           |
| `npm run db:seed:demo`       | Seed fictional organizations and users (refuses in production)                                                                                                 |
| `npm run build`              | Production builds of the API and all portals                                                                                                                   |
| `npm run admin:create`       | Create the first super admin on a real database (`ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` of 14+ characters in the environment)                           |
| `npm run smoke`              | Start the built API on a temporary database; check migrations and self-registration                                                                            |

## How the pieces fit

**Auth.** Login returns a 15-minute access token (kept in browser memory) and sets an httpOnly, SameSite=Strict refresh cookie named per portal, so signing in to one portal does not replace a session in another. Refresh tokens rotate; reusing a rotated token after a 10-second grace window (parallel tabs) revokes the whole session. Logout revokes server-side, so the access token stops working immediately. Permissions are rebuilt from the database on every request.

**Authorization.** A user holds one role per organization (`memberships`). `can(subject, permission, organizationId)` in `packages/contracts` is the only rule, used by the API and by the UI to hide navigation. Roles never carry over between organizations. The super admin has platform permissions only, with no access to clinical data.

**Contracts.** `apiRoutes` in `packages/contracts/src/routes.ts` defines every endpoint. The server registers handlers from it and parses responses with the same schemas, so unlisted fields cannot leak. The browser client validates responses too.

**Demo vs production data.** The dashboards read from a `DashboardDataSource`. With `VITE_DEMO_DATA=true` the demo source is loaded and a banner marks the screen; otherwise the dashboard shows an empty state. Build with `VITE_DEMO_DATA=false` and the demo package is not in the bundle (verified: no demo strings in the portal or API output). API config refuses `AUTO_SEED_DEMO`, PGlite and placeholder secrets when `NODE_ENV=production`.

**Localization.** English, Spanish and Arabic are complete. Hindi, Bengali, Telugu, Marathi, Tamil, Gujarati, Kannada, Malayalam, Punjabi, Odia, Assamese, Urdu (right-to-left) and Maithili cover the sign-in, navigation, common buttons and status words (`packages/i18n/src/locales/indic.ts`) and fall back to English for the rest. These are machine-assisted drafts that need review by native speakers, and consent and legal text is deliberately not translated. A patient's preferred language can be any of the 22 scheduled languages; screens for Bodo, Dogri, Kashmiri, Konkani, Manipuri, Nepali, Sanskrit, Santali and Sindhi are not provided yet. To add a locale: `LOCALES` in `packages/contracts/src/portals.ts`, a catalog in `packages/i18n/src/locales`, and an entry in `LOCALE_META`. Layout uses logical CSS properties, so RTL needs no overrides.

**Errors and logging.** Every error uses one envelope: `{ error: { code, message, requestId, details? } }`. Validation details name the failing fields, never the submitted values. Logs are structured (pino), carry the request id, and redact authorization headers, cookies, passwords and tokens.

## Patient Management module

Design, permission matrix, workflows, risks and the open decisions are in [`docs/patient-management/SPEC.md`](docs/patient-management/SPEC.md). Read section 0 first: it lists what needs your approval.

- **Screens** live in `packages/patient-ui` and are mounted by the physician (clinic staff), patient and admin portals.
- **Local one-time codes:** with `SMS_PROVIDER=console` the API prints codes to its log and appends them to `apps/api/.data/sms-outbox.jsonl`. Production refuses this setting.
- **Demo patients** (Maya Okafor, Jonas Weber, and others) are fictional, seeded only when `AUTO_SEED_DEMO=true`, and created through the real registration code.
- **Extra accounts:** `reception@` (front desk) and `northgate.admin@` (a second clinic, for linking and isolation).
- **`npm run smoke`** starts the built API on a temporary database and checks migrations and self-registration.

### Revision 2 (security decisions)

Details: [`docs/patient-management/`](docs/patient-management/) (SPEC, RBAC, API, MIGRATION_PLAN, TEST_PLAN, PRODUCTION_READINESS), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/legal/DATA_GOVERNANCE.md`](docs/legal/DATA_GOVERNANCE.md).

- Patient accounts belong to the platform organization. One permanent Patient ID, plus one MRN per clinic.
- Clinical access needs a care relationship and authorization. An appointment alone grants nothing. Receptionists see demographics only.
- Emergency (break-glass) access lasts 1 hour, is read-only and alerts administrators. More time needs the user's password.
- Merging patients needs a second administrator. Every merge stores a snapshot and can be reversed with another two-person approval.
- Adults are added to a family only by invitation and acceptance, and can revoke at any time. Children stay a separate guardian workflow.
- Mobile-code (OTP) sign-in is built but off (`OTP_LOGIN_ENABLED=false`). Production needs `SMS_PROVIDER=webhook` pointing at a real gateway.
- Uploads are scanned with ClamAV when `MALWARE_SCANNER=clamav` (required in production). Document edits and removals are protected against lost updates.
- Migrations only add. Existing databases migrate forward in place; nothing is reset.

### Production (not yet verified)

`docker-compose.prod.yml`, `docker/Dockerfile.api`, `docker/Dockerfile.web` and `docker/Caddyfile` run PostgreSQL, ClamAV, migrations, the API and Caddy (automatic HTTPS, one host name per portal). Copy `.env.production.example` to `.env.production`. These files were written without Docker available and have never been built. See `docs/patient-management/PRODUCTION_READINESS.md` for what still blocks real patient data.

### Free test deployment (Vercel + Render + Neon): test only

`render.yaml` and `apps/*/vercel.json` describe a throwaway test site, not a healthcare production environment. It runs the API in development mode with fictional data, no malware scanning, and uploads that disappear on restart. Do not enter real patient information.

- Every portal build sets `VITE_ENV_LABEL=TEST`, which pins a red "TEST ENVIRONMENT" strip to the top of every page. The strip is rendered by one shared component, and any non-empty value shows it (a typo cannot hide it). A test checks that all five `vercel.json` files stay identical.
- No super-admin account exists there by default (`DEMO_SEED_ADMINS=false`). To try the admin portal, set `DEMO_SEED_ADMINS=true` and a separate `DEMO_ADMIN_PASSWORD` of 16 or more characters.
- Each portal sends a Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, HSTS and a restrictive Permissions-Policy.
- Each `vercel.json` forwards `/api/*` to the test API at `https://carebridge-api-u00d.onrender.com`. If the Render service is recreated under another name, update all five files together (a test keeps them identical).

## Known limits

- Docker files are provided but were not run on the machine that built this (Docker was not installed). The rest was run and tested.
- Dev-only audit findings remain (esbuild inside `drizzle-kit` and `tsup`, moderate). Nothing vulnerable ships in a runtime dependency.
- A user's stored `locale` is not yet applied after login; the language picker and browser language decide.
- Patients can self-register; there is still no password reset, MFA, or staff-account management.
