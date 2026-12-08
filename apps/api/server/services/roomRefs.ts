import type { BaseVersionRow } from '../domain/inventory/baseVersions'
import { assertBedLayout } from '../domain/inventory/capacity'
import { InventoryRuleError } from '../domain/inventory/rules'
import { ConflictError, NotFoundError, ValidationError } from '../errors/domainError'
import type { hotelRepos, tenantRepos } from '../repositories'
import type { RoomBaseConfigRow, RoomRow } from '../repositories/hotel'
import type { RoomTypeRow } from '../repositories/tenant'

/*
 * The room services' shared references and rules: a body's floor, room type or room resolved in scope (or the
 * matching 4xx), a new room's beds, and the domain's rule errors as HTTP errors.
 */

/** Rethrows a caught `InventoryRuleError` as the matching HTTP-mapped `DomainError`; anything else is rethrown unchanged. */
export function rethrowAsDomainError(error: unknown): never {
  if (error instanceof InventoryRuleError) {
    throw error.kind === 'conflict' ? new ConflictError(error.code, error.message) : new ValidationError(error.code, error.message)
  }
  throw error
}

/**
 * A new room's beds: its own when sent, else its type's. Its double beds: as sent, else its type's when it takes the
 * type's beds, else none (own beds are single unless said otherwise). 422 `DOUBLE_BEDS_EXCEED_BEDS` past the beds.
 */
export function bedsOf(input: { physicalBeds?: number, doubleBeds?: number }, roomType: RoomTypeRow): { physicalBeds: number, doubleBeds: number } {
  const physicalBeds = input.physicalBeds ?? roomType.defaultPhysicalBeds
  const doubleBeds = input.doubleBeds ?? (input.physicalBeds === undefined ? roomType.defaultDoubleBeds : 0)
  try {
    assertBedLayout(physicalBeds, doubleBeds)
  }
  catch (error) {
    rethrowAsDomainError(error)
  }
  return { physicalBeds, doubleBeds }
}

export function toBaseVersionRow(row: RoomBaseConfigRow): BaseVersionRow {
  return { id: row.id, validFrom: row.validFrom, validTo: row.validTo, physicalBeds: row.physicalBeds, doubleBeds: row.doubleBeds, sellableCapacity: row.sellableCapacity }
}

export async function loadRoomInScope(hotelScoped: ReturnType<typeof hotelRepos>, roomId: string, options: { forUpdate?: boolean } = {}): Promise<RoomRow> {
  const row = await hotelScoped.rooms.findById(roomId, options)
  if (!row) throw new NotFoundError('ROOM_NOT_FOUND')
  return row
}

/**
 * An active floor of THIS hotel, or the generic body-reference 422 (never leaks whether a foreign floorId
 * exists). Row-locked (callers run inside a transaction): a concurrent floor deactivation either committed
 * before (and this sees the inactive floor) or waits until the room write commits (and then sees the room).
 */
export async function loadActiveFloorRef(hotelScoped: ReturnType<typeof hotelRepos>, floorId: string) {
  const row = await hotelScoped.floors.findById(floorId, { forUpdate: true })
  if (!row) throw new ValidationError('INVALID_REFERENCE', 'floorId does not reference a floor of this hotel')
  if (!row.isActive) throw new ConflictError('FLOOR_INACTIVE')
  return row
}

/** An active room type of THIS organization, or the generic body-reference 422. */
export async function loadActiveRoomTypeRef(tenant: ReturnType<typeof tenantRepos>, roomTypeId: string): Promise<RoomTypeRow> {
  const row = await tenant.roomTypes.findById(roomTypeId)
  if (!row) throw new ValidationError('INVALID_REFERENCE', 'roomTypeId does not reference a room type of this organization')
  if (!row.isActive) throw new ConflictError('ROOM_TYPE_INACTIVE')
  return row
}

