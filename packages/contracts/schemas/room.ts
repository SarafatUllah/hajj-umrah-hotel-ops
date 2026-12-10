import { z } from 'zod'
import { MAX_BEDS_PER_ROOM, MAX_BULK_ROOMS, MAX_ROOMS_PER_PAGE, ROOM_FEATURES } from '../constants/inventory'
import { MAX_ROOM_PRICE_ADJUSTMENT_HALALAS } from '../constants/pricing'
import { clearableText, isoDate, optionalText, pagination, safeText, uuid } from './common'

/**
 * Room numbers are accepted here only as raw text (a generous length bound, no format check) —
 * `normalizeRoomNumber` (shared/utils/roomNumber.ts) is the single place that trims, upper-cases,
 * maps Arabic-Indic digits, and validates the shape; the SERVICE calls it and reports a friendly
 * `422 INVALID_ROOM_NUMBER` for anything that fails to normalize, rather than duplicating the pattern
 * here where a client's pre-normalization text (' 401 ', '٤٠١') would otherwise be rejected too early.
 */
const rawRoomNumber = z.string().min(1).max(40)

const featureList = z.array(z.enum(ROOM_FEATURES)).max(ROOM_FEATURES.length)
const capacityValue = z.number().int().min(0).max(MAX_BEDS_PER_ROOM)
const physicalBedsValue = capacityValue.min(1)
/**
 * How many of the beds are double beds (the rest are single). Optional everywhere: left out, a new room takes its
 * type's (or none, with its own beds), and a change keeps the room's (at most its new beds). The service checks it
 * never exceeds the beds (422 `DOUBLE_BEDS_EXCEED_BEDS`).
 */
const doubleBedsValue = capacityValue.optional()

export const createRoomSchema = z.object({
  floorId: uuid,
  roomTypeId: uuid,
  roomNumber: rawRoomNumber,
  inServiceFrom: isoDate,
  physicalBeds: physicalBedsValue.optional(),
  doubleBeds: doubleBedsValue,
  sellableCapacity: capacityValue.optional(),
  features: featureList.default([]),
  notes: optionalText(2000),
}).strict()

export type CreateRoomInput = z.infer<typeof createRoomSchema>

/**
 * `.strict()` rejects any key outside this list with the generic unrecognized-keys 422. `roomNumber`
 * is deliberately ALLOWED through the schema (as opaque, unvalidated text) rather than being
 * rejected here as an unknown key — this lets the SERVICE distinguish "you tried to rename this room"
 * (422 `ROOM_NUMBER_IMMUTABLE`, a specific, documented code) from every other unknown key (generic
 * `VALIDATION_FAILED`), which a `.strict()` rejection alone cannot do (every unrecognized key
 * produces the same generic error). Capacity fields (`physicalBeds`/`sellableCapacity`) and
 * `id`/`organizationId`/`hotelId` are NOT listed here, so they fall through to the generic 422 —
 * capacity only ever changes through the base-config workflow.
 */
export const updateRoomSchema = z.object({
  floorId: uuid.optional(),
  roomTypeId: uuid.optional(),
  features: featureList.optional(),
  notes: clearableText(2000),
  roomNumber: z.string().optional(),
}).strict()

export type UpdateRoomInput = z.infer<typeof updateRoomSchema>

export const changeBaseConfigSchema = z.object({
  effectiveFrom: isoDate,
  physicalBeds: physicalBedsValue,
  doubleBeds: doubleBedsValue,
  sellableCapacity: capacityValue,
  reason: safeText(500).optional(),
}).strict()

export type ChangeBaseConfigInput = z.infer<typeof changeBaseConfigSchema>

export const retireRoomSchema = z.object({
  effectiveFrom: isoDate,
  reason: safeText(500).optional(),
}).strict()

export type RetireRoomInput = z.infer<typeof retireRoomSchema>

export const reactivateRoomSchema = z.object({
  effectiveFrom: isoDate,
  physicalBeds: physicalBedsValue,
  doubleBeds: doubleBedsValue,
  sellableCapacity: capacityValue,
  reason: safeText(500).optional(),
}).strict()

export type ReactivateRoomInput = z.infer<typeof reactivateRoomSchema>

const bulkRangeSchema = z.object({
  prefix: z.string().max(10).optional(),
  from: z.number().int().min(0).max(999_999),
  to: z.number().int().min(0).max(999_999),
  pad: z.number().int().min(0).max(10).optional(),
}).strict()

/** A room's own difference from its type's price, in halalas (±; 0 = the type's price). */
const priceAdjustment = z.number().int().min(-MAX_ROOM_PRICE_ADJUSTMENT_HALALAS).max(MAX_ROOM_PRICE_ADJUSTMENT_HALALAS)

/** One room of a bulk creation that names each room's own type (`rooms`): its number, its room type, its own price. */
const bulkRoomSchema = z.object({ number: rawRoomNumber, roomTypeId: uuid, priceAdjustmentHalalas: priceAdjustment.optional() }).strict()

/**
 * Add rooms in bulk, all or nothing. Exactly one of: `numbers` or `range` (every room of `roomTypeId`, optionally
 * with its own beds and Haji), or `rooms` (each room with its own type, taking that type's beds and Haji).
 */
export const bulkCreateRoomsSchema = z.object({
  floorId: uuid,
  roomTypeId: uuid.optional(),
  inServiceFrom: isoDate,
  numbers: z.array(rawRoomNumber).min(1).max(MAX_BULK_ROOMS).optional(),
  range: bulkRangeSchema.optional(),
  rooms: z.array(bulkRoomSchema).min(1).max(MAX_BULK_ROOMS).optional(),
  physicalBeds: physicalBedsValue.optional(),
  doubleBeds: doubleBedsValue,
  sellableCapacity: capacityValue.optional(),
}).strict().superRefine((body, ctx) => {
  const given = [body.numbers, body.range, body.rooms].filter(value => value !== undefined).length
  if (given !== 1) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Exactly one of "numbers", "range" or "rooms" must be provided' })
    return
  }
  if (body.rooms) {
    // Each room takes its own type's beds and Haji; one type for all, or one capacity for all, would contradict them.
    for (const key of ['roomTypeId', 'physicalBeds', 'doubleBeds', 'sellableCapacity'] as const) {
      if (body[key] !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `"${key}" is not allowed with "rooms": each room takes its own type's` })
    }
    return
  }
  if (body.roomTypeId === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['roomTypeId'], message: '"roomTypeId" is required with "numbers" or "range"' })
    return
  }
  const hasRange = body.range !== undefined
  if (hasRange) {
    const { from, to } = body.range!
    if (to < from) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['range', 'to'], message: '"to" must not be before "from"' })
      return
    }
    const generatedCount = to - from + 1
    if (generatedCount > MAX_BULK_ROOMS) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['range', 'to'], message: `A bulk request must not generate more than ${MAX_BULK_ROOMS} room numbers` })
    }
  }
})

export type BulkCreateRoomsInput = z.infer<typeof bulkCreateRoomsSchema>

/**
 * A floor's rooms in one go (`PUT …/floors/:floorId/rooms`), all or nothing: `add` new rooms (each with its type,
 * from `inServiceFrom`), `retype` existing ones (each takes the new type's beds and Haji from today) and `remove`
 * existing ones (deleted if never used, else out of inventory from today), and give rooms their own `prices` (a
 * difference from the type's price). At least one of them; a room retyped or removed once, priced once.
 */
export const updateFloorRoomsSchema = z.object({
  inServiceFrom: isoDate.optional(),
  add: z.array(bulkRoomSchema).max(MAX_BULK_ROOMS).optional(),
  retype: z.array(z.object({ roomId: uuid, roomTypeId: uuid }).strict()).max(MAX_BULK_ROOMS).optional(),
  remove: z.array(uuid).max(MAX_BULK_ROOMS).optional(),
  prices: z.array(z.object({ roomId: uuid, priceAdjustmentHalalas: priceAdjustment }).strict()).max(MAX_BULK_ROOMS).optional(),
}).strict().superRefine((body, ctx) => {
  if (!body.add?.length && !body.retype?.length && !body.remove?.length && !body.prices?.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Nothing to change: give "add", "retype", "remove" or "prices"' })
  }
  if (body.add?.length && body.inServiceFrom === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['inServiceFrom'], message: '"inServiceFrom" is required with "add"' })
  }
  const roomIds = [...(body.retype?.map(r => r.roomId) ?? []), ...(body.remove ?? [])]
  if (new Set(roomIds).size !== roomIds.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['retype'], message: 'A room may be retyped or removed only once' })
  }
  const priced = body.prices?.map(p => p.roomId) ?? []
  if (new Set(priced).size !== priced.length || priced.some(id => body.remove?.includes(id))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['prices'], message: 'A room may be priced only once, and not when removed' })
  }
})

export type UpdateFloorRoomsInput = z.infer<typeof updateFloorRoomsSchema>

/** Query-string flag: only the literal strings `'true'`/`'false'` are accepted — never a loosely-truthy coercion. */
const inventoryFilter = z.enum(['IN', 'OUT', 'ALL']).optional()

// `.shape` (not `.merge`) so the combined schema stays `.strict()` — `pagination()` returns a plain
// (non-strict) object, and ZodObject#merge adopts the SECOND schema's unknownKeys behavior, which
// would silently re-open this schema to arbitrary extra query params.
export const listRoomsQuerySchema = z.object({
  asOf: isoDate.optional(),
  floorId: uuid.optional(),
  roomTypeId: uuid.optional(),
  q: z.string().max(40).optional(),
  inventory: inventoryFilter,
  ...pagination({ maxPageSize: MAX_ROOMS_PER_PAGE }).shape,
}).strict()

export type ListRoomsQuery = z.infer<typeof listRoomsQuerySchema>
