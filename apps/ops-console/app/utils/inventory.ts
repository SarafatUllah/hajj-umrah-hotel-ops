import type { CapacityTimelineResult } from '@hajj/contracts/types/inventory'
import { MAX_BULK_ROOMS } from '@hajj/contracts/constants/inventory'
import { addDays, rangeLength, toEpochDay } from '@hajj/contracts/utils/dates'
import { normalizeRoomNumber } from '@hajj/contracts/utils/roomNumber'

/** A change in capacity as shown: always signed (+2, −1 reads as −1, 0 as 0). */
export function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

/**
 * The numbers of `count` rooms counted up from `first`, keeping its prefix and its digits' width ("401" → 401, 402 …;
 * "A-09" → A-09, A-10 …; a number without trailing digits gets them: "G" → G1, G2 …). Count capped at MAX_BULK_ROOMS.
 */
export function roomNumbersFrom(first: string, count: number): string[] {
  const size = Math.max(0, Math.min(Math.trunc(count) || 0, MAX_BULK_ROOMS))
  const trimmed = first.trim()
  const match = /^(.*?)(\d+)$/.exec(trimmed)
  const prefix = match ? match[1]! : trimmed
  const start = match ? Number(match[2]) : 1
  const width = match ? match[2]!.length : 0
  return Array.from({ length: size }, (_, i) => `${prefix}${String(start + i).padStart(width, '0')}`)
}

/**
 * The first number to suggest for new rooms on a floor: the floor's hundreds (level 4 → 401), after the rooms it
 * has already (three rooms → 404). A ground floor or below counts from 1. Only a suggestion: it stays editable.
 */
export function suggestedFirstRoomNumber(level: number, roomsOnFloor: number): string {
  return String(Math.max(0, level) * 100 + Math.max(0, roomsOnFloor) + 1)
}

/**
 * The number after a floor's highest room ("201" … "210" → "211"; "A-09" → "A-10"), so new rooms continue the floor's
 * numbering. Rooms of any lifecycle count (a retired room's number is never reused). `null` when no number ends in digits.
 */
export function nextRoomNumber(numbers: readonly string[]): string | null {
  let best: { prefix: string, value: number, width: number } | null = null
  for (const number of numbers) {
    const match = /^(.*?)(\d+)$/.exec(number.trim())
    if (!match) continue
    const value = Number(match[2])
    if (!best || value > best.value) best = { prefix: match[1]!, value, width: match[2]!.length }
  }
  return best ? `${best.prefix}${String(best.value + 1).padStart(best.width, '0')}` : null
}

/** The rows of a bulk creation that need fixing before it is sent: numbers that are not valid, and numbers repeated. */
export interface RoomRowProblems { invalid: Set<number>, repeated: Set<number> }

export function roomRowProblems(numbers: readonly string[]): RoomRowProblems {
  const invalid = new Set<number>()
  const repeated = new Set<number>()
  const firstIndex = new Map<string, number>()
  numbers.forEach((raw, index) => {
    const normalized = normalizeRoomNumber(raw)
    if (!normalized) {
      invalid.add(index)
      return
    }
    const earlier = firstIndex.get(normalized)
    if (earlier === undefined) {
      firstIndex.set(normalized, index)
      return
    }
    repeated.add(earlier)
    repeated.add(index)
  })
  return { invalid, repeated }
}

/** A bed count's layout when some beds are double (`null` when all are single: the count says it all). */
export function bedLayout(beds: number, doubles: number): { doubles: number, singles: number } | null {
  return doubles > 0 ? { doubles, singles: beds - doubles } : null
}

/** The Haji a bed layout sleeps: one per single bed, two per double (what a form fills in; the Haji stays editable). */
export function hajiForBeds(singles: number, doubles: number): number {
  return singles + 2 * doubles
}

/** The capacity calendar shows six whole months at a time, starting with today's month. */
export const TIMELINE_MONTHS = 6

/**
 * The capacity calendar's view (§29): six whole months, `step` views after the first (negative: before it), so
 * Earlier and Later move a whole view and two views never overlap. The first starts with today's month.
 */
export function timelineWindow(today: string, step: number): { from: string, to: string } {
  const month = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 + step * TIMELINE_MONTHS
  const firstOf = (index: number) => `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}-01`
  return { from: firstOf(month), to: addDays(firstOf(month + TIMELINE_MONTHS), -1) }
}

/**
 * One part of a room's capacity timeline: its normal capacity, a season's, nights out of inventory (`GAP`), or the
 * nights before the room was first in inventory (`NOT_OPEN`: it did not exist yet, nothing was taken out).
 */
export interface TimelinePart {
  kind: 'NORMAL' | 'SEASON' | 'GAP' | 'NOT_OPEN'
  from: string
  to: string
  nights: number
  physicalBeds: number | null
  doubleBeds: number | null
  sellableCapacity: number | null
  seasonName: string | null
  /**
   * Its real first and last night: the window cuts the first and last part, never the capacity itself. `startsOn:
   * null`: nights out of inventory up to `endsOn`; `endsOn: null`: it never ends (or, out of inventory, from then on).
   */
  startsOn: string | null
  endsOn: string | null
  /** The change from the part before (presentation only: a subtraction), `null` at the start or after a gap. */
  deltaSellable: number | null
  deltaBeds: number | null
  past: boolean
  current: boolean
}

/**
 * The server's capacity segments as timeline parts (§29): each named, the nights between segments (and after the last
 * one) as "not in inventory", the change at each boundary. The server decided every capacity; nothing is recomputed.
 * Dates are the real ones (`result.extent` for the two the window cuts), never the window's edges.
 */
export function timelineOf(result: CapacityTimelineResult): TimelinePart[] {
  const today = toEpochDay(result.meta.today)
  const part = (kind: TimelinePart['kind'], from: string, to: string, values: Partial<TimelinePart> = {}): TimelinePart => ({
    kind, from, to, nights: rangeLength({ from, to }), physicalBeds: null, doubleBeds: null, sellableCapacity: null, seasonName: null, startsOn: from, endsOn: to, deltaSellable: null, deltaBeds: null,
    past: toEpochDay(to) < today, current: toEpochDay(from) <= today && today <= toEpochDay(to), ...values,
  })
  /** Nights up to `next` (exclusive) all fall before the room's first night ever: it did not exist yet. */
  const notOpenBy = (next: string) => result.openedOn === null || next <= result.openedOn
  const parts: TimelinePart[] = []
  let cursor = result.range.from
  let previous: TimelinePart | null = null
  const lastIndex = result.segments.length - 1
  for (const [index, segment] of result.segments.entries()) {
    if (toEpochDay(segment.from) > toEpochDay(cursor)) {
      // Before the first segment, out of inventory for as long as the window can tell: "until" its last night; before
      // the room's first night ever, not open yet.
      parts.push(part(notOpenBy(segment.from) ? 'NOT_OPEN' : 'GAP', cursor, addDays(segment.from, -1), index === 0 ? { startsOn: null } : {}))
      previous = null
    }
    const values = {
      physicalBeds: segment.physicalBeds,
      doubleBeds: segment.doubleBeds,
      sellableCapacity: segment.sellableCapacity,
      seasonName: segment.periodId ? (result.refs.periods[segment.periodId]?.name ?? null) : null,
      startsOn: index === 0 && result.extent ? result.extent.firstFrom : segment.from,
      endsOn: index === lastIndex && result.extent ? result.extent.lastTo : segment.to,
      deltaSellable: previous ? segment.sellableCapacity - (previous.sellableCapacity ?? 0) : null,
      deltaBeds: previous ? segment.physicalBeds - (previous.physicalBeds ?? 0) : null,
    }
    previous = part(segment.source === 'PERIOD_OVERRIDE' ? 'SEASON' : 'NORMAL', segment.from, segment.to, values)
    parts.push(previous)
    cursor = addDays(segment.to, 1)
  }
  // After the last segment: out of inventory "from" its first night.
  if (toEpochDay(cursor) <= toEpochDay(result.range.to)) {
    // A window wholly before the room opened (or a room never in inventory) is not open yet, not out of inventory.
    const kind = lastIndex < 0 && notOpenBy(addDays(result.range.to, 1)) ? 'NOT_OPEN' : 'GAP'
    parts.push(part(kind, cursor, result.range.to, lastIndex >= 0 ? { endsOn: null } : {}))
  }
  return parts
}

/** Each night of the parts, with the part it belongs to (the calendar's days). */
export function partsByNight(parts: readonly TimelinePart[]): Map<string, TimelinePart> {
  const nights = new Map<string, TimelinePart>()
  for (const part of parts) {
    for (let night = part.from; night <= part.to; night = addDays(night, 1)) nights.set(night, part)
  }
  return nights
}

/** A room a block is for, with its Haji capacity when known (the block drawer's "up to" impact figure). */
export interface BlockRoom { id: string, roomNumber: string, haji: number | null }

/** What a room's own price is read against: a room type's public rate, its price and unit. */
export interface ReferenceRate { amountHalalas: number, unit: 'PER_PERSON_NIGHT' | 'PER_ROOM_NIGHT' }

/**
 * The rate a room type's rooms are priced against on the floor form: its public rate for `today`, else the next
 * one to start (per room before per person on the same dates); null when it has none now or later.
 */
export function referenceRate<R extends ReferenceRate & { roomTypeId: string, priceType: string, startDate: string, endDate: string }>(rates: readonly R[], roomTypeId: string, today: string): R | null {
  const candidates = rates
    .filter(rate => rate.roomTypeId === roomTypeId && rate.priceType === 'PUBLIC' && rate.endDate >= today)
    .sort((a, b) => Number(b.startDate <= today) - Number(a.startDate <= today) || a.startDate.localeCompare(b.startDate) || (a.unit === 'PER_ROOM_NIGHT' ? -1 : 1) - (b.unit === 'PER_ROOM_NIGHT' ? -1 : 1))
  return candidates[0] ?? null
}
