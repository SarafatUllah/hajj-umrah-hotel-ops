# Hajj & Umrah Hotel Operations System

Multi-hotel Hajj/Umrah hotel inventory, booking, finance, HR, compliance,
operations & analytics platform, built phase by phase as a Nuxt 4 / Nitro
modular monolith on PostgreSQL 16 with Drizzle ORM.

**Current state: Phase 2 (booking platform) is built.** On the Phase 1 inventory (hotels, rooms, seasonal capacity,
operational blocks, the room calendar, hotel documents, the isolated demo organization) it adds quotes, holds, bookings
with their pilgrims and passport photos, check-in and check-out, the occupancy calendar, booking rules (rates, agency
quotas, room mix, extra beds), customer requests and background jobs (pg-boss, with a worker process). Three principal
kinds sign in: staff (with TOTP two-factor), agency users (behind an approval gate) and customers (by phone code). Three
frontends sit on the API: the agency portal, the public site and the ops console.

Documentation:

- `docs/ARCHITECTURE.md` — architecture, the shipped design (§6–§11, §13–§15, §21–§22), the Phase 1 divergence register
  (§28) and the Phase 2 section (§29).
- `docs/MIGRATIONS.md` — migration policy, the migration chain and the `btree_gist` prerequisite.
- `docs/DEPLOY_CHECKLIST.md` — what must hold before a deployment.
- `docs/DEPLOY_VERCEL.md` — the free MVP deployment: Vercel (the apps and the API; background jobs on a 5-minute
  tick), Supabase (the database and the tick's scheduler) and Cloudflare R2 (the files).
- `docs/DEPLOYMENT_ARCHITECTURE.md` — how that deployment works: what runs where, a request, an upload and a job
  tick step by step, what is stored where, security and limits.
- `docs/UI-UX-MASTER-DIRECTION.md` — the UI/UX direction (implemented; see its status note).
- `docs/phase-2-open-questions.md` — the client questions of the Phase 2 design, with the working assumptions.
- `docs/superpowers/plans/` — the phase implementation plans, including the Phase 2 build plan and its decision records
  (historical planning documents).

## Repository layout

A pnpm workspace driven by Turborepo; every command below runs from the repository root.

| Path | Package | What it is |
|---|---|---|
| `apps/api` | `@hajj/api` | The Nuxt 4 / Nitro API (modular monolith): `server/`, the demo seed, all test suites. |
| `packages/contracts` | `@hajj/contracts` | Zod schemas, constants, business-rule registries and pure utilities shared by the API and the frontends. |
| `packages/db` | `@hajj/db` | Drizzle schema, migrations, the database client factory, migrate and drift CLIs. |
| `packages/ui` | `@hajj/ui` | The shared Nuxt layer of the frontends: design tokens (light/dark), English and Arabic (RTL), the API client, TanStack Query, formatting, the status registry and the shared components. |
| `apps/public-site` | `@hajj/public-site` | The public site (Nuxt, server-rendered): hotels, phone sign-in, a family's or group's request at the public price, its bookings, receipt and account. |
| `apps/ops-console` | `@hajj/ops-console` | The staff console (Nuxt, rendered in the browser after sign-in): sign-in with two-factor codes and the demo personas, the hotel switcher, the overview, hotels (profile, floors, settings, documents, activity), the room calendar, rooms and room detail with the capacity timeline, seasonal capacity, bookings (on an agency's behalf, changes, the desk), the front desk, occupancy (year, month, day), housekeeping, WhatsApp quotes (offer, decline, on an agency's behalf), agencies (approval, suspension, portal sign-ins), booking settings and each hotel's booking rules (rates, agency quotas, room mix, extra beds), blocks and maintenance, room types, demo data. |
| `apps/agency-portal` | `@hajj/agency-portal` | The agency portal (Nuxt, rendered in the browser after sign-in): registration and approval, quotes, search at the agency price, holds and confirmation, pilgrims, passport photos, receipts. |

The Phase 2 design is `docs/design/Hajj_Booking_Platform_Architecture_v7.pdf`; its open client questions are tracked in
`docs/phase-2-open-questions.md` and the build plan in `docs/superpowers/plans/2026-10-21-phase-2-booking-platform.md`.

## Prerequisites

- Node **22.19.0** (`.node-version`; e.g. `fnm use` or `nvm use`). `engines` allows Node 22 only, so Vercel builds
  on the version CI tests; pnpm warns (and still works) on another major.
- **pnpm 9.4.0** — pinned in `package.json` (`packageManager`); use pnpm only
  (`corepack enable` picks the pinned version).
- Docker (for the local PostgreSQL 16 container), or any PostgreSQL 16 where
  you can create the `btree_gist` extension (see `docs/MIGRATIONS.md`).

## Local setup (from zero)

1. `pnpm install`
2. `docker compose up -d` — starts PostgreSQL 16 on **localhost:5433**
   (user `hajj_umrah`, password `hajj_umrah_dev_password`), creates the
   `hajj_umrah_dev` and `hajj_umrah_test` databases and the `btree_gist`
   extension in both (`packages/db/docker/init.sql`, first start of the volume only).
   Wait until `docker compose ps` reports the service `healthy`.
3. `cp apps/api/.env.example apps/api/.env` and set `NUXT_SESSION_PASSWORD` to a random secret
   of **at least 32 characters** (e.g. `openssl rand -base64 48`). Replace the two PII placeholders:
   `PII_ENCRYPTION_KEYS=k1:<key>` and `PII_LOOKUP_KEY=<key>`, where each `<key>` is the output of
   `openssl rand -base64 32` (32 random bytes; the lookup key must differ from the encryption key). The server rejects
   the placeholders. Every variable is documented in `apps/api/.env.example`.
4. `pnpm db:migrate` — applies all migrations to the database in
   `DATABASE_URL` (`hajj_umrah_dev`).
5. `pnpm db:seed` — creates (or resets to its baseline) the demo
   organization; see [Demo organization](#demo-organization).
6. `pnpm dev` — starts the API at http://localhost:3000 (the frontends are started separately, see
   [Frontends](#frontends)). Check
   `GET http://localhost:3000/api/health` → `{"status":"ok","db":"ok"}`.

Sign in with `POST /api/auth/login` and a JSON body
`{ "organizationSlug": "demo", "email": "<persona email>", "password": "<demo password>" }`;
the response sets the session cookie. `GET /api/auth/me` returns the
signed-in user, organization, roles, permissions and hotel access.

The test suites use `apps/api/.env.test` (committed, test-only values) and the
`hajj_umrah_test` database; integration tests refuse to run against a
database whose name does not end in `_test`.

## Developer workflow

| Command | What it does |
|---|---|
| `pnpm dev` | Development server with hot reload (the API). |
| `pnpm --filter @hajj/api worker` | Background worker: the heavy job tier (passport reading), or every queue with `WORKER_JOBS=all` (when the API only enqueues). Where nothing runs all the time (Vercel's free plan), a scheduler calls `POST /api/jobs/tick` instead (`JOBS_TICK_SECRET`). Run it beside the API in every deployment; `JOBS_MODE` (default `light`) sets what the API itself works. |
| `pnpm rbac:sync` | Upserts the permission catalogue and grants the built-in roles this release's permissions and 2FA flags (additive, idempotent). Run after the migrations. |
| `pnpm build` | Production build (`.output/`). |
| `pnpm db:migrate` | Apply pending migrations to `DATABASE_URL`. |
| `pnpm db:seed` | Create/reset the demo organization (refused under `APP_ENV=production` unless `ALLOW_DEMO_SEED=true`). |
| `pnpm db:generate --name <name>` | Generate one migration from a `packages/db/schema/**` change (then read the SQL — `docs/MIGRATIONS.md`). |
| `pnpm db:check` | Validate the migration history (`drizzle-kit check`). |
| `pnpm db:drift` | Fail if the schema and the committed migrations differ. |
| `pnpm lint` | ESLint (includes the layering/scope import rules). |
| `pnpm typecheck` | `nuxt typecheck`. |
| `pnpm typecheck:types` | Compile-only type tests (`apps/api/tests/types`). |
| `pnpm test:unit` | Unit tests of every package, run by turbo (the API's `apps/api/tests/unit/**`, the shared layer's own tests), no database. `pnpm test` is the same. |
| `pnpm test:integration` | Migrates `hajj_umrah_test`, then runs `apps/api/tests/integration/**` (incl. the Phase 1 acceptance scenario) against real PostgreSQL. Needs `docker compose up -d`. |
| `pnpm test:integration:fresh` | Rebuilds the test database schema from zero (`pnpm db:test:reset`), then runs `pnpm test:integration`. |
| `pnpm test:http` | Black-box HTTP suite (`apps/api/tests/http/**`): migrates the test database, builds the production artifact (`nuxt build`), starts `node .output/server/index.mjs` on a free port, waits for `/api/health` and sends real HTTP requests. `HTTP_TEST_SKIP_BUILD=1` reuses an existing build. Uploaded test files go to a temporary directory. |
| `pnpm verify` | Every gate CI runs, in order: lint, typecheck, type-level tests, `db:check`, `db:drift`, unit, integration, HTTP. Needs the database container. |

Before pushing: `pnpm verify`; after any migration change also
`pnpm test:integration:fresh`.

CI (`.github/workflows/ci.yml`) runs the same gates in four jobs — `static`,
`unit`, `integration` and `http` — against a fresh PostgreSQL 16 service.

## Demo organization

`pnpm db:seed` builds one isolated, deterministic **demo organization** (slug `demo`, flagged `is_demo`): 5 hotels
(3 Makkah, 2 Madinah), 360 rooms in 4 organization-level room types, versioned base capacity with renovations,
retirements and temporary closures, 24 seasonal capacity periods (Ramadan, Hajj, Umrah peak) with 830 room overrides,
operational blocks (including cancelled and ended-early ones) and 9 personas with hotel-scoped access. The story it
tells: MKK-GRAND room 401 is a Quad (4/4) that becomes 6/6 during Hajj 2027 (2027-05-01 to 2027-07-31), MKK-AJYAD
averages 3.88 beds per room (310 ÷ 80 on 2025-07-01), and different roles see different hotels.

Every id is derived from a stable key (UUID v5), and all randomness is seeded, so the same anchor date always produces
the same data and a reset recreates the **same ids** (sessions and bookmarks stay valid).

> **DEMO CREDENTIAL — NEVER USE IN PRODUCTION.** All nine personas share the public demo password
> `DemoPassword123!` (organization slug `demo`). It exists only for the demo organization, is published here on
> purpose, and must never be used for a real account. Do not seed the demo organization into a production
> database.

| Login (`@demo.alsafahotels.test`) | Display name | Role | Hotels | Phase 1 |
|---|---|---|---|---|
| `admin` | Faisal Al-Otaibi | Super Admin (+ demo reset) | all | yes |
| `manager.grand` | Nora Al-Qahtani | Hotel Manager | MKK-GRAND | yes |
| `manager.madinah` | Omar Siddiqui | Hotel Manager | MED-CENT, MED-QUBA | yes |
| `reservations` | Aisha Rahman | Reservation Manager | MKK-GRAND, MKK-AJYAD, MKK-AZIZ | yes (read-only inventory) |
| `accountant` | Khalid Al-Harbi | Accountant | all | bookings (read), rates (read and write), other booking rules (read) |
| `hr` | Maryam Yusuf | HR Manager | MKK-GRAND, MKK-AJYAD, MED-CENT | later phases |
| `reception.grand` | Ahmed Hassan | Reception | MKK-GRAND | yes (read-only inventory) |
| `reception.ajyad` | Imran Chowdhury | Reception | MKK-AJYAD | yes (read-only inventory) |
| `management` | Sarah Al-Mutairi | Read-only Management | all | yes (read-only) |

The booking platform's demo data comes with it: every hotel's rates for its room types from the anchor date over
540 days (public per person and per room, the agency default about 8 % lower; a hotel's own price level), and one
approved agency, **Al-Noor Travels**, whose portal user `bookings@alnoor-travels.demo` signs in with the same demo
password. The public site books at the public prices for customers who sign in by phone (`SMS_DRIVER=log` in
development writes the code to the API's log).

The full email is the login plus the domain, e.g. `manager.grand@demo.alsafahotels.test`. Hotel codes: MKK-GRAND
(Al Safa Grand Makkah), MKK-AJYAD (Al Safa Ajyad Towers), MKK-AZIZ (Al Safa Aziziyah Residence), MED-CENT (Al Safa
Madinah Central), MED-QUBA (Al Safa Quba Suites). "Phase 1" is presentation only: every account can sign in and every
role keeps exactly its normal permissions (HR has no inventory or booking permission, so it sees the hotels list only; the Accountant has
bookings and rates but no inventory). A persona without access to a hotel gets the same 404 as for a hotel that does not exist.

### Demo environment variables

| Variable | Default | Meaning |
|---|---|---|
| `DEMO_ANCHOR_DATE` | `2026-09-01` | Real ISO date (between 2000-01-01 and 2100-12-31) every time-relative demo row hangs off (running maintenance, ended-early and historical blocks). Seasonal periods are fixed calendar dates. |
| `ALLOW_DEMO_SEED` | `false` | The demo seed and reset **refuse to run with `APP_ENV=production`** unless this is `true`. Never set it on a real production deployment. |
| `DEMO_SIGN_IN_ENABLED` | `false` | Turns on the public demo sign-in endpoint below. `true` only takes effect with `APP_ENV=development` or `demo`. With `APP_ENV=production`, `true` is a configuration error and the server refuses to start; with `APP_ENV=staging`, `true` is a valid configuration (the server starts) but the endpoint stays closed (unknown-route 404). |

Invalid values (a non-boolean flag, a calendar-invalid date) are configuration errors, never silent defaults.

### Demo sign-in endpoint

`GET /api/public/demo-sign-in` (no session) is **unauthenticated metadata for a demo login screen, not authentication**:
it returns `{ organizationSlug, password, personas: [{ email, fullName, roleName, hotels: [{ code, name }],
phase1Available }] }` so a sign-in page can offer one-click demo logins, and it never signs anyone in, never sets a
cookie and exposes no hash, id or tenant data. It answers **404, identical to an unknown route**, unless
`DEMO_SIGN_IN_ENABLED=true` **and** `APP_ENV` is `development` or `demo`, **and** an organization with slug `demo` and
`is_demo = true` exists. Production never serves it (and refuses to start with the flag on); staging never serves it
(it starts normally with the flag on and answers the 404).

### Resetting the demo

`POST /api/admin/demo/reset` (permission `organization.resetDemo`, held only by the demo organization's Super Admin —
any other caller gets 403; body optional: `{ "anchorDate": "YYYY-MM-DD" }`, nothing else is accepted) deletes and
recreates the demo organization in **one transaction** (all or nothing; concurrent resets are serialized) under the
same ids, then records a `DEMO_RESET` audit entry. No other organization is touched. Stored document files are not
cleaned up by a reset (the demo has none). `pnpm db:seed` does the same without the audit entry: re-running it returns
the demo organization to its baseline.

## Frontends

Each frontend is a Nuxt app that extends the shared layer `@hajj/ui`. The layer forwards the app's own `/api/**` to the
API — only the path prefixes that app uses (the public site: `/api/public/`, `/api/customer/`; the agency portal:
`/api/agency/`, `/api/public/`; the ops console: the staff endpoints and the demo sign-in, never the agency or
customer ones; anything else is 404 on its origin), with the visitor's address in `X-Forwarded-For` — so sessions are first-party cookies; the API lists each
frontend's origin in `ALLOWED_ORIGINS` and runs with `TRUST_PROXY=true` behind them.

| App | Dev port | Run |
|---|---|---|
| Public site (`apps/public-site`) | 3001 | `pnpm --filter @hajj/public-site dev` (API on `NUXT_API_PROXY_TARGET`, default `http://localhost:3000`) |
| Agency portal (`apps/agency-portal`) | 3002 | `pnpm --filter @hajj/agency-portal dev` |
| Ops console (`apps/ops-console`) | 3003 | `pnpm --filter @hajj/ops-console dev` |

Runtime variables of a frontend: `NUXT_API_PROXY_TARGET` (the API's internal origin), `NUXT_API_PROXY_TRUST_PROXY`
(`true` only when the frontend itself sits behind one proxy that sets `X-Forwarded-For`) and, for the public site and
the agency portal, `NUXT_PUBLIC_ORGANIZATION_SLUG` (the organization whose hotels they sell; default `demo`, so set it) and, for the public site,
`NUXT_PUBLIC_TURNSTILE_SITE_KEY` (the Cloudflare Turnstile site key) and, for the public site and the agency portal,
`NUXT_PUBLIC_OPS_CONSOLE_URL` (the ops console's public address: a receipt's QR code opens its front desk with the
check-in code filled in, after `#` so no server sees it; unset, the QR holds the bare code). Lint, typecheck and
unit tests of every package run with the root `pnpm lint`, `pnpm typecheck` and `pnpm test:unit`.

**Open each frontend on its own host name in development**, e.g. `http://site.localhost:3001`,
`http://agency.localhost:3002` and `http://ops.localhost:3003` (browsers resolve `*.localhost` to this machine), and
list those origins in `ALLOWED_ORIGINS`. Browsers share cookies between ports of one host, and every principal uses
the same session cookie: on plain `localhost`, signing in to one app signs you out of the others. Deployed, each app
has its own host, so this never happens there.

## Environment and deployment

`apps/api/.env.example` documents every variable the API reads (database, session, PII keys, request security, SMS and
captcha, jobs, passport reading, storage, demo). Before any deployment work through `docs/DEPLOY_CHECKLIST.md`; in short:
secure cookies and a strong session password, PII keys from a secret manager, staff two-factor enforcement
(`STAFF_2FA_ENFORCEMENT=required-roles`, mandatory in production), the demo seed and demo sign-in off, `btree_gist`
available, migrations applied before the new version takes traffic, `pnpm rbac:sync` run, a worker beside the API, and
lasting, backed-up file storage for documents and passport images (a persistent directory, or a private S3-compatible
bucket with `STORAGE_DRIVER=s3`). For a free demo on Vercel, Supabase and Cloudflare R2, follow `docs/DEPLOY_VERCEL.md`.
