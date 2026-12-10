import { ConflictError, ValidationError, type DomainError } from './domainError'

/** The subset of a real Postgres error (as reported by the `postgres` driver) that translation needs. */
export interface PgErrorInfo {
  code: string
  constraint?: string
  table?: string
  detail?: string
}

// Drizzle's postgres-js driver wraps every failed query in a
// `DrizzleQueryError`, which carries the original driver error on `.cause` —
// `DrizzleQueryError` itself has no `.code`. A cyclic `.cause` chain must
// never spin forever, so unwrapping is capped at a small, fixed depth.
const MAX_CAUSE_DEPTH = 4

function isPgErrorLike(value: unknown): value is { code: string, constraint_name?: string, table_name?: string, detail?: string } {
  return typeof value === 'object' && value !== null && typeof (value as { code?: unknown }).code === 'string'
}

/**
 * Unwraps `err` (and, up to `MAX_CAUSE_DEPTH` levels, its `.cause` chain)
 * looking for a Postgres-shaped error (a `code`/SQLSTATE, plus the optional
 * `constraint_name`/`table_name`/`detail` fields the wire protocol attaches).
 * Returns `null` for anything else, including a plain `Error` with no cause.
 */
export function extractPgError(err: unknown): PgErrorInfo | null {
  let current: unknown = err
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    if (current === null || current === undefined) return null
    if (isPgErrorLike(current)) {
      return {
        code: current.code,
        constraint: current.constraint_name,
        table: current.table_name,
        detail: current.detail,
      }
    }
    if (!(current instanceof Error)) return null
    current = current.cause
  }
  return null
}

/**
 * Per-constraint overrides. Keyed by the Postgres constraint name (stable
 * across environments, unlike message text). `kind` must agree with the
 * SQLSTATE family the constraint belongs to (`conflict` for a unique
 * violation, `validation` for a foreign-key/check violation) — it only
 * refines the `code`/`message` that the generic SQLSTATE mapping below would
 * otherwise produce. Each later schema task adds its own entries here.
 */
export const CONSTRAINT_MESSAGES: Record<string, { kind: 'conflict' | 'validation', code: string, message: string }> = {
  organization_slug_unique: { kind: 'conflict', code: 'ORGANIZATION_SLUG_TAKEN', message: 'An organization with this slug already exists' },
  app_user_org_email_unique: { kind: 'conflict', code: 'USER_EMAIL_TAKEN', message: 'A user with this email already exists in this organization' },
  // Phase 2a accounts: an agency's licence number and an agency user's e-mail are unique per organization.
  agency_org_license_unique: { kind: 'conflict', code: 'ALREADY_EXISTS', message: 'An agency with this licence number is already registered' },
  agency_user_org_email_unique: { kind: 'conflict', code: 'ALREADY_EXISTS', message: 'An agency user with this e-mail already exists' },
  // Phase 2a booking rules (exclusion constraints 23P01 and a unique key 23505 -> 'conflict').
  rate_no_overlap: { kind: 'conflict', code: 'RANGE_OVERLAP', message: 'Another rate of this room type, price type and unit covers some of these nights' },
  agency_quota_no_overlap: { kind: 'conflict', code: 'RANGE_OVERLAP', message: 'Another quota for this agency (or the default) covers some of these nights' },
  allocation_rule_no_overlap: { kind: 'conflict', code: 'RANGE_OVERLAP', message: 'Another room-mix rule covers some of these group sizes' },
  extra_bed_policy_hotel_type_unique: { kind: 'conflict', code: 'ALREADY_EXISTS', message: 'This room type already has an extra-bed policy' },
  // Phase 2b holds: the room locks make these the last line of defence, not the usual answer (v7 §10, §16).
  booking_room_one_owner: { kind: 'conflict', code: 'OPTION_UNAVAILABLE', message: 'A room of this option was just taken by another booker; search again' },
  booking_room_one_occupancy: { kind: 'conflict', code: 'OPTION_UNAVAILABLE', message: 'A room of this option now holds pilgrims of the other gender; search again' },
  booking_quote_once: { kind: 'conflict', code: 'QUOTE_ALREADY_USED', message: 'This quote is already used by another booking' },
  // Unique violation (23505) -> kind must be 'conflict' to agree with the SQLSTATE-derived generic
  // kind, or translateDbError rejects this entry outright (Task 5 rule). Code is the generic
  // ALREADY_EXISTS (Task 12 ruling PF-13-adjacent) rather than a bespoke HOTEL_CODE_TAKEN, so every
  // later aggregate's duplicate-key conflict reads the same machine code; the message stays specific.
  hotel_org_code_unique: { kind: 'conflict', code: 'ALREADY_EXISTS', message: 'A hotel with this code already exists' },
  // Task 13: same rule — the constraint's SQLSTATE is 23505 (unique_violation), so kind must be 'conflict'.
  floor_hotel_level_unique: { kind: 'conflict', code: 'ALREADY_EXISTS', message: 'A floor with this level already exists in this hotel' },
  room_type_org_code_unique: { kind: 'conflict', code: 'ALREADY_EXISTS', message: 'A room type with this code already exists' },
  // Task 14: room numbers are unique per hotel for the room's entire lifetime (a retired room's
  // number stays reserved), so this fires both on true duplicate-create races AND on reusing a
  // retired room's number — both are the same generic ALREADY_EXISTS conflict.
  room_hotel_number_unique: { kind: 'conflict', code: 'ALREADY_EXISTS', message: 'A room with this number already exists in this hotel' },
  // Task 14: exclusion_violation (23P01), not unique_violation — kind must be 'conflict' to agree
  // with the SQLSTATE-derived generic kind for 23P01 (see SQLSTATE_MAP below), or translateDbError
  // rejects this entry outright (Task 5 rule). Fires when a base-config version would overlap an
  // existing one for the same room (the DB's exclusion constraint is the final arbiter against
  // concurrent base changes).
  room_base_config_no_overlap: { kind: 'conflict', code: 'RANGE_OVERLAP', message: 'This base-configuration change overlaps an existing version for this room' },
  // Task 15: a capacity period's name must be unique per hotel (23505 unique_violation -> kind 'conflict').
  capacity_period_hotel_name_unique: { kind: 'conflict', code: 'ALREADY_EXISTS', message: 'A capacity period with this name already exists in this hotel' },
  // Task 15: exclusion_violation (23P01), same technique as room_base_config_no_overlap — fires when
  // a room override would overlap another override of the same room (same period being extended into
  // another period's override, or two overlapping periods applied to the same room).
  room_override_no_overlap: { kind: 'conflict', code: 'RANGE_OVERLAP', message: 'This change would give a room two capacity overrides on the same night' },
  // Task 15: foreign_key_violation (23503) — an override whose dates have drifted from its period's
  // own (organization_id, hotel_id, period_id, valid_from, valid_to) is structurally impossible to
  // insert/update without violating this composite FK first.
  room_override_period_dates_fk: { kind: 'validation', code: 'INVALID_REFERENCE', message: 'An override\'s dates must match its capacity period\'s dates' },
  // Task 16: exclusion_violation (23P01) -> kind 'conflict'. Fires when a room would get two ACTIVE
  // blocks of the SAME kind on one night (the DB is the final arbiter against concurrent creates; the
  // service's friendly BLOCK_OVERLAP pre-check runs first). Its 40P01 deadlock twin is handled by the
  // block service's local translateBlockWriteError, exactly like Task 15's override writes.
  room_block_no_overlap: { kind: 'conflict', code: 'RANGE_OVERLAP', message: 'This room already has an active block of the same kind on one or more of these nights' },
  // Task 16: foreign_key_violation (23503) — the block's room must belong to the same organization AND hotel.
  room_block_room_fk: { kind: 'validation', code: 'INVALID_REFERENCE', message: 'The room does not belong to this hotel' },
  // Task 16: check_violation (23514) — kind 'validation'; the generic CONSTRAINT_VIOLATION code, with a specific message.
  room_block_kind_check: { kind: 'validation', code: 'CONSTRAINT_VIOLATION', message: 'Unknown block kind' },
  // Double beds count among the beds (the services check first; these are the backstop).
  room_type_double_beds_check: { kind: 'validation', code: 'DOUBLE_BEDS_EXCEED_BEDS', message: 'Double beds are counted among the beds: at most as many as the beds' },
  room_base_config_double_beds_check: { kind: 'validation', code: 'DOUBLE_BEDS_EXCEED_BEDS', message: 'Double beds are counted among the beds: at most as many as the beds' },
  room_override_double_beds_check: { kind: 'validation', code: 'DOUBLE_BEDS_EXCEED_BEDS', message: 'Double beds are counted among the beds: at most as many as the beds' },
  room_block_range_check: { kind: 'validation', code: 'CONSTRAINT_VIOLATION', message: 'A block\'s end date must not be before its start date' },
  room_block_reason_check: { kind: 'validation', code: 'CONSTRAINT_VIOLATION', message: 'A block needs a non-blank reason' },
  room_block_ended_early_check: { kind: 'validation', code: 'CONSTRAINT_VIOLATION', message: 'An early end records its time, actor and original end date together' },
  room_block_end_state_check: { kind: 'validation', code: 'CONSTRAINT_VIOLATION', message: 'A block cannot be both cancelled and ended early' },
  room_block_original_end_check: { kind: 'validation', code: 'CONSTRAINT_VIOLATION', message: 'An ended-early block\'s original end must be after its new end' },
}

/** Generic mapping by SQLSTATE, applied before the per-constraint registry above. */
const SQLSTATE_MAP: Record<string, { kind: 'conflict' | 'validation' | 'internal', code: string }> = {
  '23505': { kind: 'conflict', code: 'ALREADY_EXISTS' }, // unique_violation
  '23P01': { kind: 'conflict', code: 'RANGE_OVERLAP' }, // exclusion_violation
  '23503': { kind: 'validation', code: 'INVALID_REFERENCE' }, // foreign_key_violation
  '23514': { kind: 'validation', code: 'CONSTRAINT_VIOLATION' }, // check_violation
  '55000': { kind: 'internal', code: 'IMMUTABLE_AUDIT_VIOLATION' }, // object_not_in_prerequisite_state (immutable audit rows)
  '22003': { kind: 'validation', code: 'VALUE_OUT_OF_RANGE' }, // numeric_value_out_of_range (a number too large for its column)
}

/**
 * Translates a real (or realistically shaped) database error into a
 * `DomainError`, or returns `null` when `err` is not a recognized database
 * error — callers rethrow the original error in that case so it surfaces as
 * an internal error instead of being silently swallowed.
 */
export function translateDbError(err: unknown): DomainError | null {
  const pg = extractPgError(err)
  if (!pg) return null

  const generic = SQLSTATE_MAP[pg.code]
  if (!generic) return null
  // 55000 (an attempted UPDATE/DELETE of an immutable audit row) is a bug in
  // our own code, not a client-facing condition — it surfaces as a generic
  // internal error instead of a translated DomainError.
  if (generic.kind === 'internal') return null

  const specific = pg.constraint ? CONSTRAINT_MESSAGES[pg.constraint] : undefined
  // SQLSTATE is the sole authority for which DomainError subclass gets
  // thrown. The registry may only refine `code`/`message`, never the
  // error class — a `CONSTRAINT_MESSAGES` entry whose declared `kind`
  // disagrees with the SQLSTATE-derived `kind` is a config/programmer
  // error, not a translatable condition: treat it as unrecognized so it
  // falls through apiHandler's normal internal/unknown-error path
  // (logged, generic 500) instead of silently trusting either side.
  if (specific && specific.kind !== generic.kind) return null

  const code = specific?.code ?? generic.code
  const message = specific?.message ?? code

  return generic.kind === 'conflict' ? new ConflictError(code, message) : new ValidationError(code, message)
}

/** The constraint a database error names when the registry has no message of its own for it (for the operators' log). */
export function unregisteredConstraintOf(err: unknown): string | null {
  const constraint = extractPgError(err)?.constraint
  return constraint && !CONSTRAINT_MESSAGES[constraint] ? constraint : null
}

/** For a `.catch()` around a write: a known constraint violation becomes its DomainError, anything else is rethrown unchanged. */
export function rethrowDbError(error: unknown): never {
  throw translateDbError(error) ?? error
}
