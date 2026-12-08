# Migration policy

Migrations are **forward-only**. There is no down-migration tooling and none
should be added: fixing a mistake means writing a new forward migration, not
reverting an old one.

## The current chain

Migrations live in `packages/db/migrations/` (SQL files plus Drizzle's
`meta/_journal.json` and snapshots) and are applied in journal order:

| File | Phase / task | Contents |
|---|---|---|
| `0000_famous_wallop.sql` | Phase 0 | `organization`, `app_user`, `role`, `permission`, `role_permission`, `user_role`, `audit_log` |
| `0001_tenancy_hardening.sql` | Phase 1, Task 3 | `CREATE EXTENSION IF NOT EXISTS btree_gist`; `user_role.organization_id` (backfilled, cross-organization rows purged); `UNIQUE (organization_id, id)` on `app_user` and `role`; composite tenancy foreign keys |
| `0002_hotel_core.sql` | Task 6 | `hotel`, `hotel_setting`, `user_hotel_access`, `app_user.all_hotels`; `audit_log.hotel_id` + indexes + the `BEFORE UPDATE` immutability trigger |
| `0003_floors_room_types.sql` | Task 13 | `floor`, `room_type` |
| `0004_rooms_base_config.sql` | Task 14 | `room`, `room_base_config` + exclusion constraint `room_base_config_no_overlap` |
| `0005_capacity_periods.sql` | Task 15 | `capacity_period`, `room_capacity_override` + exclusion constraint `room_override_no_overlap` + the dates-sync composite FK (`ON UPDATE CASCADE`) |
| `0006_room_blocks.sql` | Task 16 | `room_operational_block` (incl. the ended-early columns) + partial exclusion constraint `room_block_no_overlap` |
| `0007_documents.sql` | Task 19 | `document_asset`, `hotel_document` |
| `0008_security_prerequisites.sql` | Phase 2a, security prerequisites | `rate_limit_bucket`; `app_user.totp_*` and `session_version` (+ check `app_user_totp_consistency`); `role.requires_two_factor` (backfilled for SUPER_ADMIN / HOTEL_MANAGER) |
| `0009_booking_platform.sql` | Phase 2a, booking schema | the booking-platform tables of `ARCHITECTURE.md` §6.2; hand-appended exclusion constraints (`booking_room_one_owner`, `booking_room_one_occupancy`, `booking_room_no_duplicate`, `guest_stay_one_bed_per_night`, `rate_no_overlap`, `agency_quota_no_overlap`, `allocation_rule_no_overlap`), the booking→claim status-sync and claim-status guard triggers, the deferred containment constraint triggers, the `forbid_row_update` trigger on `booking_change` / `pii_access_log`, the `room_night_occupancy(...)` seat-counting function; plus `role_permission_permission_idx` (an FK without a covering index, found by `schemaInvariants.test.ts`) |
| `0010_customer_otp.sql` | Phase 2a, customers | `otp_challenge` (hashed SMS sign-in codes) |
| `0011_document_sequence.sql` | Phase 2a, quotes | `document_sequence` (per-organization, per-year reference counters: `Q-2027-0001`, later `B-…`) |
| `0012_booking_agency_live_index.sql` | Phase 2b, holds | `booking_agency_live_idx`: an agency's live bookings per hotel (the quota count under the hold's quota lock) |
| `0013_passport_ai_consent.sql` | Phase 2 | `booking_setting.passport_ai_allowed` (default `false`): the organization's opt-in to the external passport reader |
| `0014_details_reminder.sql` | Phase 2 | `booking.details_reminded_at`: set when the details reminder is sent |
| `0015_event_receipt.sql` | Phase 2 | `event_receipt`: one row per (organization, event, handler), the guard that lets a domain-event handler run at most once per event |
| `0016_guest_data_retention.sql` | Phase 2 | `booking_setting.guest_data_retention_months` (1–120, default 24); `booking_guest_detail.erased_at` |
| `0017_no_show_policy.sql` | Phase 2 | `booking_setting.no_show_releases_seats` (default `false`) |
| `0018_room_occupancy_except_booking.sql` | Phase 2 | `room_night_occupancy(...)` gains `p_except_booking_id` (the function is dropped and recreated; five-argument calls keep their meaning) |
| `0019_customer_account_closure.sql` | Phase 2 | `customer.phone` becomes nullable; `customer.closed_at` (a closed account keeps its row without phone, name or e-mail) and its check constraint |
| `0020_review_indexes.sql` | Phase 2 (review) | indexes on `booking`, `hotel_task` and `passport_scan` (three old indexes dropped); **data:** existing passport image filenames become `passport.<ext>` |
| `0021_ended_booking_scans.sql` | Phase 2 (review) | **data:** scans of cancelled or expired bookings lose their reading and become due for deletion at once |
| `0022_customer_email_sign_in.sql` | Phase 2 (D-P2-68) | customer sign-in by e-mail: `customer.email_verified_at`, the partial unique index `customer_org_verified_email_unique`, checks `customer_email_check` / `customer_email_verified_check`, `customer_closed_check` replaced (an open account has a phone or a verified e-mail); `otp_challenge.phone` nullable, `otp_challenge.email` + `otp_challenge_email_idx`, checks `otp_challenge_destination_check` / `otp_challenge_email_check`; **data:** existing contact e-mails trimmed and lower-cased, malformed ones (and any left on a closed account) cleared |
| `0023_single_and_double_beds.sql` | Rooms | `room_base_config.double_beds`, `room_capacity_override.double_beds`, `room_type.default_double_beds` (default 0) and their checks (never more than the beds) |
| `0024_room_price_adjustment.sql` | Rooms | `room.price_adjustment_halalas` (a room's own ± difference from its type's price, default 0, check ±1,000,000) and `booking_price_line.price_adjustment_halalas`; `booking_price_line_unique` rebuilt to include it (an ACCESS EXCLUSIVE lock on `booking_price_line`, waited for at most 5 s: `lock_timeout`) |

`0020`, `0021` and `0022` rewrite existing rows; `docs/DEPLOY_CHECKLIST.md` says what to check before release.

## Committed migrations are immutable

**Once a migration is committed it is immutable.** Never edit, rename,
reorder or delete a committed migration file (or its journal/snapshot
entries) — not even a comment. Databases that already applied it would
silently diverge from fresh ones. A correction is always a new migration.

Hand-editing a *generated* migration is allowed **only before its first
commit**, and only to:

- (a) reorder statements,
- (b) add backfills for existing rows,
- (c) append raw SQL Drizzle cannot express itself (extensions, exclusion
  constraints, triggers).

## Making a schema change

1. Change the Drizzle schema in `packages/db/schema/**`.
2. Generate exactly one migration for the task:

   ```sh
   pnpm db:generate --name <task-slug>
   ```

3. **Read the generated SQL** in `packages/db/migrations/` before committing: check
   for unintended drops/renames, table rewrites on large tables, missing
   backfills for `NOT NULL` columns, and add any raw SQL the schema DSL
   cannot express (rule (c) above).
4. `pnpm db:check` and `pnpm db:drift` must be clean (below).
5. Prove the whole chain on an empty database: `pnpm test:integration:fresh`.
6. A migration that touches existing rows (a backfill or a column narrowing)
   also needs a data-preserving test written against the migration harness
   (`apps/api/tests/integration/support/migrationHarness.ts`, see
   `apps/api/tests/integration/db/tenancyHardening.migration.test.ts`).

## Drift and schema checks

- `pnpm db:check` runs `drizzle-kit check` — validates the migration
  history itself (no gaps, no conflicting revisions).
- `pnpm db:drift` runs [`packages/db/scripts/checkDrift.ts`](../packages/db/scripts/checkDrift.ts) —
  fails if `packages/db/schema/**` has diverged from `packages/db/migrations/**`, i.e. if
  `pnpm db:generate` would produce a new migration right now. It removes
  whatever it generated and restores the journal, so it never leaves files
  behind. Run it after any schema change and before committing.

Neither connects to a database (they diff files, not a running instance),
but `packages/db/drizzle.config.ts` requires `DATABASE_URL` to be set, so CI passes a
placeholder value.

The database CLIs run inside `packages/db` and load their environment through
`packages/db/env.ts`: variables already in the process win, then `packages/db/.env`, then
`apps/api/.env` (the file local development already has). Every root `pnpm db:*` command
therefore works unchanged after the monorepo split.

## Fresh-database verification

`pnpm test:integration:fresh` = `pnpm db:test:reset` (drops and recreates the
`public` and `drizzle` schemas of the **`*_test`** database — it refuses any
other database name — and replays every migration from `0000`) followed by
`pnpm test:integration`. CI's integration and HTTP jobs always start from an
empty PostgreSQL 16 service database, so every run also proves the chain
applies from zero.

## The `btree_gist` extension

The exclusion constraints combine equality columns (`room_id`, `kind`,
`owner_key`, …) with a range overlap, which needs the `btree_gist`
extension. Migration `0001_tenancy_hardening` creates it as its first
statement (`CREATE EXTENSION IF NOT EXISTS btree_gist`), and `0004`, `0005`
and `0006` and `0009` repeat the same idempotent statement before their constraints, so
applying the chain from an empty database creates it automatically.

Consequences for operators:

- The database role that runs migrations must be allowed to run
  `CREATE EXTENSION btree_gist` (on PostgreSQL 13+ `btree_gist` is a
  *trusted* extension: a non-superuser with `CREATE` privilege on the
  database may create it), **or** the extension must be created beforehand
  by an administrator (`CREATE EXTENSION IF NOT EXISTS btree_gist;` in the
  target database). The statements in the migrations are then no-ops.
- Never edit an old migration to remove or change these statements; handle
  privilege problems by pre-creating the extension.
- The local Docker setup (`packages/db/docker/init.sql`) pre-creates it in both the
  dev and test databases.

## Applying migrations in an environment

`pnpm db:migrate` (`packages/db/migrate.ts`) applies every pending migration to the
database named by `DATABASE_URL`. In a deployment, migrations run **before**
the new application version receives traffic, and a failed migration stops
the deploy (see `docs/DEPLOY_CHECKLIST.md`). Migrations are forward-only:
there is no automated down step to roll a schema back.
