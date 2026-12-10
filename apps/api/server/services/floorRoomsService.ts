import type { BaseConfigOrigin } from '@hajj/contracts/constants/inventory'
import { MAX_BULK_ROOMS } from '@hajj/contracts/constants/inventory'
import type { UpdateFloorRoomsInput } from '@hajj/contracts/schemas/room'
import type { FloorRoomsResult } from '@hajj/contracts/types/rooms'
import { addDays, type IsoDate, todayInTimezone } from '@hajj/contracts/utils/dates'
import { normalizeRoomNumber } from '@hajj/contracts/utils/roomNumber'
import { planBaseChange } from '../domain/inventory/baseVersions'
import { extractPgError, translateDbError } from '../errors/dbErrors'
import { ConflictError, ValidationError } from '../errors/domainError'
import { hotelRepos, tenantRepos } from '../repositories'
import type { RoomBaseConfigRow, RoomRow } from '../repositories/hotel'
import type { HotelRow, RoomTypeRow } from '../repositories/tenant'
import type { AuthContext } from '../security/authContext'
import type { HotelScope } from '../security/scope'
import { authorizeHotel } from '../security/authorize'
import { orgCan } from '../domain/rbac/authorize'
import { recordAudit } from './audit'
import { assertBookingsStillFit } from './booking'
import { calendarOptionsFor } from './calendarOptions'
import { type RoomListItem, toBaseVersion, toRoomListItem } from './roomDto'
import { bedsOf, loadActiveFloorRef, loadActiveRoomTypeRef, loadRoomInScope, rethrowAsDomainError, toBaseVersionRow } from './roomRefs'

/** The database handle a repository accepts (a service may not import db/client itself). */
type DbOrTx = Parameters<typeof hotelRepos>[0]
type HotelScoped = ReturnType<typeof hotelRepos>
type Tenant = ReturnType<typeof tenantRepos>
type FloorRow = Awaited<ReturnType<typeof loadActiveFloorRef>>
/** A room to create: its number as typed, its room type, and its own price difference (absent = the type's price). */
export interface RequestedRoom { raw: string, roomTypeId: string, priceAdjustmentHalalas?: number }
export interface NewRoom { roomNumber: string, roomTypeId: string, priceAdjustmentHalalas: number }
/** Beds and Haji every new room gets instead of its type's (`numbers`/`range` only). */
export interface OwnCapacity { physicalBeds?: number, doubleBeds?: number, sellableCapacity?: number }

/**
 * The rooms to create with their numbers normalized as stored: 422 `TOO_MANY_ROOMS`, `INVALID_ROOM_NUMBER`, or
 * `DUPLICATE_ROOM_NUMBER` (`details.duplicates`) for numbers repeated within the request. Checked before any write.
 */
export function checkedRoomNumbers(requested: readonly RequestedRoom[]): NewRoom[] {
  if (requested.length > MAX_BULK_ROOMS) {
    throw new ValidationError('TOO_MANY_ROOMS', `A bulk request must not create more than ${MAX_BULK_ROOMS} rooms`)
  }
  const rooms: NewRoom[] = []
  for (const { raw, roomTypeId, priceAdjustmentHalalas } of requested) {
    const roomNumber = normalizeRoomNumber(raw)
    if (!roomNumber) throw new ValidationError('INVALID_ROOM_NUMBER', `"${raw}" is not a valid room number`)
    rooms.push({ roomNumber, roomTypeId, priceAdjustmentHalalas: priceAdjustmentHalalas ?? 0 })
  }
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const { roomNumber } of rooms) {
    if (seen.has(roomNumber)) duplicates.add(roomNumber)
    seen.add(roomNumber)
  }
  if (duplicates.size > 0) {
    throw new ValidationError('DUPLICATE_ROOM_NUMBER', 'Duplicate room numbers within the request', { duplicates: [...duplicates] })
  }
  return rooms
}

/** Whether the caller sees prices (`rate.view`, as for every rate, or `rate.manage` — who sets a room's price sees it): rooms sent to anyone else leave their own price out. */
export function seesRoomPrices(ctx: AuthContext): boolean {
  return orgCan(ctx.authz, 'rate.view') || orgCan(ctx.authz, 'rate.manage')
}

/** A room's own price is a price: setting one takes `rate.manage` as well (403 otherwise). */
export async function authorizeRoomPrices(ctx: AuthContext, hotelId: string, isSettingPrices: boolean): Promise<void> {
  if (isSettingPrices) await authorizeHotel(ctx, 'rate.manage', hotelId)
}

/**
 * Creates rooms on a floor inside the caller's transaction: every room row, its first base version (its type's
 * beds and Haji, or `own`) and one `ROOM_CREATED` audit row each. A number this hotel has ever used — a retired
 * room's included — fails the whole request with 409 `ROOM_NUMBER_CONFLICT` (`details.conflicts`).
 */
export async function insertRooms(ctx: AuthContext, hotel: HotelRow, hotelScoped: HotelScoped, tenant: Tenant, floorRow: FloorRow, rooms: readonly NewRoom[], inServiceFrom: IsoDate, own: OwnCapacity = {}): Promise<RoomListItem[]> {
  // Each distinct type once, in request order, so a bad reference fails the same way every time.
  const typesById = new Map<string, RoomTypeRow>()
  for (const { roomTypeId } of rooms) {
    if (!typesById.has(roomTypeId)) typesById.set(roomTypeId, await loadActiveRoomTypeRef(tenant, roomTypeId))
  }

  // Lifetime-uniqueness pre-check: a retired room's number still counts (every row in `room` counts forever).
  // The DB's unique constraint re-checks it, but checking here first fails with a friendly `details.conflicts`.
  const existing = await hotelScoped.rooms.findByNumbers(rooms.map(r => r.roomNumber))
  if (existing.length > 0) {
    throw new ConflictError('ROOM_NUMBER_CONFLICT', 'One or more room numbers already exist in this hotel', { conflicts: existing.map(r => r.roomNumber) })
  }

  const explicit = own.physicalBeds !== undefined || own.doubleBeds !== undefined || own.sellableCapacity !== undefined
  const origin: BaseConfigOrigin = explicit ? 'MANUAL' : 'BULK'
  const capacityByType = new Map([...typesById.values()].map(type => [type.id, {
    ...bedsOf(own, type),
    sellableCapacity: own.sellableCapacity ?? type.defaultSellableCapacity,
  }]))

  let createdRooms: RoomRow[]
  let baseVersions: RoomBaseConfigRow[]
  try {
    createdRooms = await hotelScoped.rooms.insertMany(rooms.map(({ roomNumber, roomTypeId, priceAdjustmentHalalas }) => ({ floorId: floorRow.id, roomTypeId, roomNumber, priceAdjustmentHalalas, features: [], notes: null })))
    baseVersions = await hotelScoped.roomBaseConfigs.insertMany(createdRooms.map(r => ({
      roomId: r.id,
      validFrom: inServiceFrom,
      validTo: null,
      ...capacityByType.get(r.roomTypeId)!,
      origin,
      createdBy: ctx.identity.userId,
    })))
  }
  catch (error) {
    throw translateDbError(error) ?? error
  }

  // One ROOM_CREATED audit row per room, in the SAME transaction: an audit failure rolls every insert back.
  for (const r of createdRooms) {
    await recordAudit(tenant.audit, ctx.identity.userId, { hotelId: hotel.id, entityType: 'room', entityId: r.id, action: 'ROOM_CREATED', before: null, after: r })
  }

  const asOf = todayInTimezone(hotel.timezone, ctx.now())
  const versionsByRoom = new Map(baseVersions.map(v => [v.roomId, [toBaseVersion(v)]]))
  // Rooms created in THIS transaction cannot have blocks yet (room_block_room_fk needs the room first).
  const calendarOptions = await calendarOptionsFor(hotelScoped)
  return createdRooms.map(r => toRoomListItem({ room: r, seesPrices: seesRoomPrices(ctx), floor: floorRow, roomType: typesById.get(r.roomTypeId)!, versions: versionsByRoom.get(r.id) ?? [], overrides: [], periodRefs: new Map(), blocks: [], calendarOptions, asOf }))
}

/**
 * Gives a room on this floor another room type, and that type's beds and Haji from `today` on: a version not yet
 * started is corrected in place (a room being set up has no past night to keep); a started one is closed the night
 * before and a new one opened (`planBaseChange`). Past nights are never rewritten. Returns false when the room
 * already has that type (nothing written).
 */
async function retypeRoom(ctx: AuthContext, hotel: HotelRow, hotelScoped: HotelScoped, tenant: Tenant, floorRow: FloorRow, roomId: string, roomType: RoomTypeRow, today: IsoDate): Promise<boolean> {
  const room = await loadRoomInScope(hotelScoped, roomId, { forUpdate: true })
  if (room.floorId !== floorRow.id) throw new ValidationError('INVALID_REFERENCE', 'roomId does not reference a room on this floor')
  if (room.roomTypeId === roomType.id) return false

  const versions = await hotelScoped.roomBaseConfigs.versionsForRoom(room.id)
  const next = { physicalBeds: roomType.defaultPhysicalBeds, doubleBeds: roomType.defaultDoubleBeds, sellableCapacity: roomType.defaultSellableCapacity }
  const current = versions.at(-1)
  if (!current || current.validTo !== null) throw new ConflictError('ROOM_NOT_IN_INVENTORY', 'The room is retired (or scheduled to retire); reactivate it before changing its type')
  const sameCapacity = current.physicalBeds === next.physicalBeds && current.doubleBeds === next.doubleBeds && current.sellableCapacity === next.sellableCapacity

  if (!sameCapacity) {
    const corrected = current.validFrom >= today && await hotelScoped.roomBaseConfigs.correctUnstarted(current.id, today, { ...next, origin: 'MANUAL' })
    if (!corrected) {
      let plan: ReturnType<typeof planBaseChange>
      try {
        plan = planBaseChange(versions.map(toBaseVersionRow), today, today, next)
      }
      catch (error) {
        rethrowAsDomainError(error)
      }
      try {
        await hotelScoped.roomBaseConfigs.closeVersion(plan.close.id, plan.close.validTo)
        await hotelScoped.roomBaseConfigs.insert({ roomId: room.id, ...plan.insert, origin: 'MANUAL', reason: 'Room type changed', createdBy: ctx.identity.userId })
      }
      catch (error) {
        throw translateDbError(error) ?? error
      }
    }
  }

  await hotelScoped.rooms.update(room.id, { roomTypeId: roomType.id, updatedAt: ctx.now() })
  await recordAudit(tenant.audit, ctx.identity.userId, { hotelId: hotel.id, entityType: 'room', entityId: room.id, action: 'ROOM_UPDATED', before: { roomTypeId: room.roomTypeId }, after: { roomTypeId: roomType.id } })
  if (!sameCapacity) {
    await recordAudit(tenant.audit, ctx.identity.userId, {
      hotelId: hotel.id,
      entityType: 'room',
      entityId: room.id,
      action: 'ROOM_BASE_CHANGED',
      before: { physicalBeds: current.physicalBeds, doubleBeds: current.doubleBeds, sellableCapacity: current.sellableCapacity },
      after: { validFrom: current.validFrom >= today ? current.validFrom : today, ...next },
      reason: 'Room type changed',
    })
  }
  return true
}

/** Gives a room on this floor its own price difference; false when it has that one already (nothing written). */
async function repriceRoom(ctx: AuthContext, hotel: HotelRow, hotelScoped: HotelScoped, tenant: Tenant, floorRow: FloorRow, roomId: string, priceAdjustmentHalalas: number): Promise<boolean> {
  const room = await loadRoomInScope(hotelScoped, roomId, { forUpdate: true })
  if (room.floorId !== floorRow.id) throw new ValidationError('INVALID_REFERENCE', 'roomId does not reference a room on this floor')
  if (room.priceAdjustmentHalalas === priceAdjustmentHalalas) return false
  await hotelScoped.rooms.update(room.id, { priceAdjustmentHalalas, updatedAt: ctx.now() })
  await recordAudit(tenant.audit, ctx.identity.userId, { hotelId: hotel.id, entityType: 'room', entityId: room.id, action: 'ROOM_UPDATED', before: { priceAdjustmentHalalas: room.priceAdjustmentHalalas }, after: { priceAdjustmentHalalas } })
  return true
}

/** Postgres `foreign_key_violation`: something (a booking, task, override or block) still points at the room. */
const FOREIGN_KEY_VIOLATION = '23503'

/** Deletes a room and its versions in a savepoint; false (nothing deleted) when anything still references it. */
async function deleteIfUnreferenced(tx: DbOrTx, scope: HotelScope, roomId: string): Promise<boolean> {
  try {
    await tx.transaction(async (savepoint) => {
      const repos = hotelRepos(savepoint, scope)
      await repos.roomBaseConfigs.deleteForRoom(roomId)
      await repos.rooms.delete(roomId)
    })
    return true
  }
  catch (error) {
    if (extractPgError(error)?.code === FOREIGN_KEY_VIOLATION) return false
    throw translateDbError(error) ?? error
  }
}

/**
 * Takes a room on this floor away. A room not yet in service with nothing pointing at it is deleted outright (its
 * number is free again); any other room leaves inventory from `today` with its past kept, like a retirement
 * (409 `ROOM_HAS_FUTURE_OVERRIDES` / `ROOM_HAS_ACTIVE_BLOCKS` first; 409 `ROOM_IN_USE` when it is not yet in
 * service but already used). Returns which of the two happened.
 */
async function removeRoom(ctx: AuthContext, hotel: HotelRow, tx: DbOrTx, scope: HotelScope, floorRow: FloorRow, roomId: string, today: IsoDate): Promise<'DELETED' | 'RETIRED'> {
  const hotelScoped = hotelRepos(tx, scope)
  const tenant = tenantRepos(tx, ctx.scope)
  const room = await loadRoomInScope(hotelScoped, roomId, { forUpdate: true })
  if (room.floorId !== floorRow.id) throw new ValidationError('INVALID_REFERENCE', 'roomId does not reference a room on this floor')
  const versions = await hotelScoped.roomBaseConfigs.versionsForRoom(room.id)
  const current = versions.at(-1)
  if (!current || current.validTo !== null) throw new ConflictError('ROOM_NOT_IN_INVENTORY', 'The room is retired (or scheduled to retire) already')

  const notStarted = versions[0]!.validFrom >= today
  if (notStarted && await deleteIfUnreferenced(tx, scope, room.id)) {
    await recordAudit(tenant.audit, ctx.identity.userId, { hotelId: hotel.id, entityType: 'room', entityId: room.id, action: 'ROOM_DELETED', before: room, after: null })
    return 'DELETED'
  }
  if (notStarted) {
    throw new ConflictError('ROOM_IN_USE', 'The room is not in service yet but is already booked or has tasks, overrides or blocks; it cannot be removed')
  }
  if (await hotelScoped.roomCapacityOverrides.existsEndingOnOrAfter(room.id, today)) {
    throw new ConflictError('ROOM_HAS_FUTURE_OVERRIDES', 'This room has a seasonal capacity override from today on; remove it first')
  }
  if (await hotelScoped.operationalBlocks.existsActiveEndingOnOrAfter(room.id, today)) {
    throw new ConflictError('ROOM_HAS_ACTIVE_BLOCKS', 'This room has an active block from today on; cancel it first')
  }

  const plan = planLeaveFrom(versions, today)
  try {
    if (plan.dropped.length) await hotelScoped.roomBaseConfigs.deleteStartingOnOrAfter(room.id, today)
    if (plan.close) await hotelScoped.roomBaseConfigs.closeVersion(plan.close.id, plan.close.validTo)
  }
  catch (error) {
    throw translateDbError(error) ?? error
  }
  await recordAudit(tenant.audit, ctx.identity.userId, {
    hotelId: hotel.id,
    entityType: 'room',
    entityId: room.id,
    action: 'ROOM_RETIRED',
    before: { validTo: plan.served.validTo, scheduledVersions: plan.dropped },
    after: { validTo: plan.close?.validTo ?? plan.served.validTo },
    reason: 'Removed from the floor',
  })
  return 'RETIRED'
}

interface LeavePlan {
  /** The last version that has served a night (it starts before `today`). */
  served: RoomBaseConfigRow
  /** Set when `served` still covers `today`: it ends the night before. */
  close: { id: string, validTo: IsoDate } | null
  /** Versions starting `today` or later (a retype made today, a change scheduled for later): never served, dropped. */
  dropped: { id: string, validFrom: IsoDate, validTo: IsoDate | null, physicalBeds: number, sellableCapacity: number }[]
}

/**
 * How a room that has served nights leaves inventory from `today`: the version covering today ends the night before,
 * and every version not started yet is dropped. So a room retyped earlier today (its new version starts today) or
 * with a capacity change scheduled for later leaves like any other, instead of being refused as "in use".
 */
function planLeaveFrom(versions: readonly RoomBaseConfigRow[], today: IsoDate): LeavePlan {
  const served = versions.filter(v => v.validFrom < today).at(-1)!
  const dropped = versions.filter(v => v.validFrom >= today).map(v => ({ id: v.id, validFrom: v.validFrom, validTo: v.validTo, physicalBeds: v.physicalBeds, sellableCapacity: v.sellableCapacity }))
  const coversToday = served.validTo === null || served.validTo >= today
  return { served, dropped, close: coversToday ? { id: served.id, validTo: addDays(today, -1) } : null }
}

/**
 * A floor's rooms in one go (`room.manage`, and `capacity.manage` to change types), ALL-OR-NOTHING in one
 * transaction: existing rooms given another type (with that type's beds and Haji from today, §1.4) or their own price
 * (`rate.manage` too: a booking already made keeps its frozen price), existing rooms
 * removed (`removeRoom`) and new rooms added — after the removals, so a deleted room's number can be reused. A lower
 * capacity or a removed room may not strand pilgrims already booked (409, nothing saved).
 */
export async function updateFloorRooms(ctx: AuthContext, hotelId: string, floorId: string, input: UpdateFloorRoomsInput): Promise<FloorRoomsResult> {
  const { hotel, scope } = await authorizeHotel(ctx, 'room.manage', hotelId)
  const retype = input.retype ?? []
  if (retype.length) await authorizeHotel(ctx, 'capacity.manage', hotelId)
  const newRooms = checkedRoomNumbers((input.add ?? []).map(r => ({ raw: r.number, roomTypeId: r.roomTypeId, priceAdjustmentHalalas: r.priceAdjustmentHalalas })))
  await authorizeRoomPrices(ctx, hotelId, !!input.prices?.length || newRooms.some(r => r.priceAdjustmentHalalas !== 0))

  return ctx.db.transaction(async (tx) => {
    const hotelScoped = hotelRepos(tx, scope)
    const tenant = tenantRepos(tx, ctx.scope)
    const floorRow = await loadActiveFloorRef(hotelScoped, floorId)
    const today = todayInTimezone(hotel.timezone, ctx.now())
    // Every room changed, locked up front in ascending id order (as every multi-room writer does), so this can't
    // deadlock with a capacity or block change taking the same rooms; the per-room locks below are then already held.
    await hotelScoped.rooms.lockByIds([...retype.map(r => r.roomId), ...(input.prices ?? []).map(p => p.roomId), ...(input.remove ?? [])])

    const retyped: string[] = []
    for (const { roomId, roomTypeId } of retype) {
      const roomType = await loadActiveRoomTypeRef(tenant, roomTypeId)
      if (await retypeRoom(ctx, hotel, hotelScoped, tenant, floorRow, roomId, roomType, today)) retyped.push(roomId)
    }
    const repriced: string[] = []
    for (const { roomId, priceAdjustmentHalalas } of input.prices ?? []) {
      if (await repriceRoom(ctx, hotel, hotelScoped, tenant, floorRow, roomId, priceAdjustmentHalalas)) repriced.push(roomId)
    }

    const deleted: string[] = []
    const retired: string[] = []
    for (const roomId of input.remove ?? []) {
      const outcome = await removeRoom(ctx, hotel, tx, scope, floorRow, roomId, today)
      if (outcome === 'DELETED') deleted.push(roomId)
      else retired.push(roomId)
    }
    // v7 §10: a smaller type or a removed room may not strand pilgrims booked from today on (rolls everything back, 409).
    await assertBookingsStillFit(tx, scope, { roomIds: [...retyped, ...retired], from: today, to: null })

    const created = newRooms.length ? await insertRooms(ctx, hotel, hotelScoped, tenant, floorRow, newRooms, input.inServiceFrom!) : []
    return { created, retyped, repriced, deleted, retired }
  })
}
