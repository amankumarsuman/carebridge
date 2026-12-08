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

`patient@`, `physician@` (two clinics, to try organization switching), `clinic.admin@` (physician portal), `lab@`, `pharmacy@`, `admin@` (super admin).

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

## How the pieces fit

**Auth.** Login returns a 15-minute access token (kept in browser memory) and sets an httpOnly, SameSite=Strict refresh cookie named per portal, so signing in to one portal does not replace a session in another. Refresh tokens rotate; reusing a rotated token after a 10-second grace window (parallel tabs) revokes the whole session. Logout revokes server-side, so the access token stops working immediately. Permissions are rebuilt from the database on every request.

**Authorization.** A user holds one role per organization (`memberships`). `can(subject, permission, organizationId)` in `packages/contracts` is the only rule, used by the API and by the UI to hide navigation. Roles never carry over between organizations. The super admin has platform permissions only, with no access to clinical data.

**Contracts.** `apiRoutes` in `packages/contracts/src/routes.ts` defines every endpoint. The server registers handlers from it and parses responses with the same schemas, so unlisted fields cannot leak. The browser client validates responses too.

**Demo vs production data.** The dashboards read from a `DashboardDataSource`. With `VITE_DEMO_DATA=true` the demo source is loaded and a banner marks the screen; otherwise the dashboard shows an empty state. Build with `VITE_DEMO_DATA=false` and the demo package is not in the bundle (verified: no demo strings in the portal or API output). API config refuses `AUTO_SEED_DEMO`, PGlite and placeholder secrets when `NODE_ENV=production`.

**Localization.** Add a locale in `packages/contracts/src/portals.ts` (`LOCALES`) and a catalog in `packages/i18n/src/locales`. The compiler lists missing keys. Layout uses logical CSS properties, so RTL needs no overrides.

**Errors and logging.** Every error uses one envelope: `{ error: { code, message, requestId, details? } }`. Validation details name the failing fields, never the submitted values. Logs are structured (pino), carry the request id, and redact authorization headers, cookies, passwords and tokens.

## Patient Management module

Design, permission matrix, workflows, risks and the open decisions are in [`docs/patient-management/SPEC.md`](docs/patient-management/SPEC.md). Read section 0 first: it lists what needs your approval.

- **Screens** live in `packages/patient-ui` and are mounted by the physician (clinic staff), patient and admin portals.
- **Local one-time codes:** with `SMS_PROVIDER=console` the API prints codes to its log and appends them to `apps/api/.data/sms-outbox.jsonl`. Production refuses this setting.
- **Demo patients** (Maya Okafor, Jonas Weber, and others) are fictional, seeded only when `AUTO_SEED_DEMO=true`, and created through the real registration code. If you pulled this module onto an older dev database, delete `apps/api/.data` once: patients now belong to the platform organization.
- **Extra accounts:** `reception@` (front desk) and `northgate.admin@` (a second clinic, for linking and isolation).
- **`npm run smoke`** starts the built API on a temporary database and checks migrations and self-registration.

## Known limits

- Docker files are provided but were not run on the machine that built this (Docker was not installed). The rest was run and tested.
- Dev-only audit findings remain (esbuild inside `drizzle-kit` and `tsup`, moderate). Nothing vulnerable ships in a runtime dependency.
- A user's stored `locale` is not yet applied after login; the language picker and browser language decide.
- Patients can self-register; there is still no password reset, MFA, or staff-account management.
