import type { CapacityTimelineResult } from '@hajj/contracts/types/inventory'
import { MAX_BULK_ROOMS } from '@hajj/contracts/constants/inventory'
import { addDays, rangeLength, toEpochDay } from '@hajj/contracts/utils/dates'
import { normalizeRoomNumber, roomNumbersOfRange } from '@hajj/contracts/utils/roomNumber'

/** A change in capacity as shown: always signed (+2, −1 reads as −1, 0 as 0). */
export function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

/** The numbering of a bulk room creation as the form holds it: a range, or a pasted list (one per line). */
export interface RoomNumbering { mode: 'range' | 'list', prefix: string, from: number, to: number, pad: number, list: string }

/**
 * The numbers a bulk creation would add, normalized as the API will store them, the problems to fix first, and how
 * many were asked for (`requested` above `MAX_BULK_ROOMS`: nothing is built — a mistyped range must not hang the page).
 */
export interface RoomNumberPreview { numbers: string[], invalid: string[], duplicates: string[], requested: number }

export function roomNumberPreview(numbering: RoomNumbering): RoomNumberPreview {
  const lines = numbering.mode === 'list' ? numbering.list.split('\n').map(line => line.trim()).filter(Boolean) : []
  const requested = numbering.mode === 'range' ? Math.max(0, numbering.to - numbering.from + 1) : lines.length
  if (requested > MAX_BULK_ROOMS) return { numbers: [], invalid: [], duplicates: [], requested }
  const raw = numbering.mode === 'range'
    ? roomNumbersOfRange({ prefix: numbering.prefix || undefined, from: numbering.from, to: numbering.to, pad: numbering.pad || undefined })
    : lines
  const seen = new Set<string>()
  const invalid: string[] = []
  const duplicates = new Set<string>()
  for (const entry of raw) {
    const normalized = normalizeRoomNumber(entry)
    if (!normalized) invalid.push(entry)
    else if (seen.has(normalized)) duplicates.add(normalized)
    else seen.add(normalized)
  }
  return { numbers: [...seen], invalid, duplicates: [...duplicates], requested }
}

/** A bed count's layout when some beds are double (`null` when all are single: the count says it all). */
export function bedLayout(beds: number, doubles: number): { doubles: number, singles: number } | null {
  return doubles > 0 ? { doubles, singles: beds - doubles } : null
}

/** The Haji a bed layout sleeps: one per single bed, two per double (what a form fills in; the Haji stays editable). */
export function hajiForBeds(singles: number, doubles: number): number {
  return singles + 2 * doubles
}

/** The capacity timeline shows twelve whole months at a time, from the month before today's. */
export const TIMELINE_MONTHS = 12
const TIMELINE_LEAD_MONTHS = 1

/**
 * The capacity timeline's view (§29): twelve whole months, `step` views after the first (negative: before it), so
 * Earlier and Later move a whole view and two views never overlap. The first starts the month before today's.
 */
export function timelineWindow(today: string, step: number): { from: string, to: string } {
  const month = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - TIMELINE_LEAD_MONTHS + step * TIMELINE_MONTHS
  const firstOf = (index: number) => `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}-01`
  return { from: firstOf(month), to: addDays(firstOf(month + TIMELINE_MONTHS), -1) }
}

/** One part of a room's capacity timeline: its normal capacity, a season's, or nights out of inventory. */
export interface TimelinePart {
  kind: 'NORMAL' | 'SEASON' | 'GAP'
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
  const parts: TimelinePart[] = []
  let cursor = result.range.from
  let previous: TimelinePart | null = null
  const lastIndex = result.segments.length - 1
  for (const [index, segment] of result.segments.entries()) {
    if (toEpochDay(segment.from) > toEpochDay(cursor)) {
      // Before the first segment, out of inventory for as long as the window can tell: "until" its last night.
      parts.push(part('GAP', cursor, addDays(segment.from, -1), index === 0 ? { startsOn: null } : {}))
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
  if (toEpochDay(cursor) <= toEpochDay(result.range.to)) parts.push(part('GAP', cursor, result.range.to, lastIndex >= 0 ? { endsOn: null } : {}))
  return parts
}

/** A room a block is for, with its Haji capacity when known (the block drawer's "up to" impact figure). */
export interface BlockRoom { id: string, roomNumber: string, haji: number | null }
