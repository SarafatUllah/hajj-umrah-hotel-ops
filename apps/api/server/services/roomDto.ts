import type { BaseConfigOrigin, RoomFeature } from '@hajj/contracts/constants/inventory'
import { type IsoDate, toEpochDay } from '@hajj/contracts/utils/dates'
import { type BaseVersion, type CapacityOverride, baseCapacityAt, effectiveCapacityAt } from '../domain/inventory/capacity'
import { type BlockInput, type CalendarOptions, buildRoomSegments } from '../domain/inventory/calendar'
import { type PeriodPhase, periodPhase } from '../domain/inventory/capacityPeriodRules'
import { nextCapacityChange, type NextChangeCapacity } from '../domain/inventory/nextChange'
import type { FloorRow, RoomBaseConfigRow, RoomCapacityOverrideRow, RoomOperationalBlockRow, RoomRow } from '../repositories/hotel'
import type { RoomTypeRow } from '../repositories/tenant'
import type { PeriodRef, CapacityValues } from '@hajj/contracts/types/inventory'
import type { EffectiveCapacityDto, NextChangeDto, RoomListItem, RoomDetail } from '@hajj/contracts/types/rooms'

export type { EffectiveCapacityDto, NextChangeDto, RoomListItem, RoomDetail }

export type { PeriodRef, CapacityValues }

export type { PeriodPhase }

export function toBaseVersion(row: RoomBaseConfigRow): BaseVersion {
  return { validFrom: row.validFrom, validTo: row.validTo, physicalBeds: row.physicalBeds, doubleBeds: row.doubleBeds, sellableCapacity: row.sellableCapacity }
}

/** `BlockInput` (the pure calendar shape) from a persisted, ACTIVE block row (callers pass only non-cancelled blocks). */
export function toBlockInput(row: RoomOperationalBlockRow): BlockInput {
  return { id: row.id, kind: row.kind as BlockInput['kind'], from: row.startDate, to: row.endDate }
}

/** `CapacityOverride` (the pure domain shape) from a persisted override row — drops `id`/`organizationId`/etc., which the domain layer never needs. */
export function toCapacityOverride(row: RoomCapacityOverrideRow): CapacityOverride {
  return { periodId: row.periodId, validFrom: row.validFrom, validTo: row.validTo, physicalBeds: row.physicalBeds, doubleBeds: row.doubleBeds, sellableCapacity: row.sellableCapacity }
}

function toEffectiveCapacityDto(cap: { physicalBeds: number, doubleBeds: number, sellableCapacity: number, source: 'BASE' | 'PERIOD_OVERRIDE', periodId: string | null } | NextChangeCapacity, periodRefs: Map<string, PeriodRef>): EffectiveCapacityDto {
  return { physicalBeds: cap.physicalBeds, doubleBeds: cap.doubleBeds, sellableCapacity: cap.sellableCapacity, source: cap.source, period: cap.periodId ? (periodRefs.get(cap.periodId) ?? null) : null }
}

function toNextChangeDto(next: ReturnType<typeof nextCapacityChange>, periodRefs: Map<string, PeriodRef>): NextChangeDto | null {
  if (!next) return null
  if (next.kind === 'LEAVES_INVENTORY') return next
  return { kind: next.kind, date: next.date, capacity: toEffectiveCapacityDto(next.capacity, periodRefs) }
}

function lifecycleOf(versions: BaseVersion[]): { inServiceFrom: IsoDate, lastNight: IsoDate | null } {
  const sorted = [...versions].sort((a, b) => toEpochDay(a.validFrom) - toEpochDay(b.validFrom))
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  return { inServiceFrom: first?.validFrom ?? '', lastNight: last?.validTo ?? null }
}

export interface RoomDtoRefs {
  room: RoomRow
  /** The caller may see prices (`rate.view`): else the room's own price difference is left out (`null`). */
  seesPrices: boolean
  floor: Pick<FloorRow, 'id' | 'level' | 'label'>
  roomType: Pick<RoomTypeRow, 'id' | 'code' | 'name'>
  versions: BaseVersion[]
  /** Every override relevant to the capacity computed here (never filtered narrower than the caller's own window needs — see `roomService.ts`'s callers for what each one fetches). */
  overrides: CapacityOverride[]
  /** Resolved `PeriodRef`s for every `periodId` appearing in `overrides`, keyed by period id. */
  periodRefs: Map<string, PeriodRef>
  /** The room's ACTIVE operational blocks covering `asOf` (Task 16, S5) — they decide `status` with the verified precedence. */
  blocks: BlockInput[]
  /** The hotel's calendar options (its `inventory.maintenanceBlocksSales` setting). */
  calendarOptions: CalendarOptions
  asOf: IsoDate
}

export function toRoomListItem(refs: RoomDtoRefs): RoomListItem {
  const { room, floor, roomType, versions, overrides, periodRefs, blocks, calendarOptions, asOf } = refs
  const base = baseCapacityAt(versions, asOf)
  const effective = effectiveCapacityAt(versions, overrides, asOf)
  const segments = buildRoomSegments({ roomId: room.id, versions, overrides, blocks }, { from: asOf, to: asOf }, calendarOptions)
  const status = segments[0]!.status

  return {
    id: room.id,
    roomNumber: room.roomNumber,
    priceAdjustmentHalalas: refs.seesPrices ? room.priceAdjustmentHalalas : null,
    floor: { id: floor.id, level: floor.level, label: floor.label },
    roomType: { id: roomType.id, code: roomType.code, name: roomType.name },
    features: room.features as RoomFeature[],
    asOf,
    inInventory: status !== 'NOT_IN_INVENTORY',
    lifecycle: lifecycleOf(versions),
    base,
    effective: effective ? toEffectiveCapacityDto(effective, periodRefs) : null,
    status,
    nextChange: toNextChangeDto(nextCapacityChange(versions, overrides, asOf), periodRefs),
  }
}

export function toRoomDetail(refs: RoomDtoRefs & { baseVersionRows: RoomBaseConfigRow[], overrideRows: RoomCapacityOverrideRow[], today: IsoDate }): RoomDetail {
  const listItem = toRoomListItem(refs)
  const sortedRows = [...refs.baseVersionRows].sort((a, b) => a.validFrom.localeCompare(b.validFrom))
  const sortedOverrideRows = [...refs.overrideRows].sort((a, b) => a.validFrom.localeCompare(b.validFrom))

  return {
    ...listItem,
    notes: refs.room.notes,
    createdAt: refs.room.createdAt.toISOString(),
    updatedAt: refs.room.updatedAt.toISOString(),
    baseVersions: sortedRows.map(row => ({
      id: row.id,
      validFrom: row.validFrom,
      validTo: row.validTo,
      physicalBeds: row.physicalBeds,
      doubleBeds: row.doubleBeds,
      sellableCapacity: row.sellableCapacity,
      origin: row.origin as BaseConfigOrigin,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    })),
    seasons: sortedOverrideRows.flatMap((row) => {
      const period = refs.periodRefs.get(row.periodId)
      if (!period) return [] // structurally impossible (composite FK) — defensive, never silently fabricates a period ref
      return [{
        overrideId: row.id,
        period: { ...period, phase: periodPhase(period, refs.today) },
        physicalBeds: row.physicalBeds,
        doubleBeds: row.doubleBeds,
        sellableCapacity: row.sellableCapacity,
      }]
    }),
  }
}
