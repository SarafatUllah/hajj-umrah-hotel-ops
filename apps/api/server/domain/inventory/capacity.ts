import { type IsoDate, type NightRange, containsDate, fromEpochDay, rangeLength, toEpochDay } from '@hajj/contracts/utils/dates'
import type { CapacitySource, CapacitySegment } from '@hajj/contracts/types/inventory'
import { InventoryRuleError } from './rules'

export type { CapacitySource, CapacitySegment }

export interface BaseVersion { validFrom: IsoDate, validTo: IsoDate | null, physicalBeds: number, doubleBeds: number, sellableCapacity: number }
export interface CapacityOverride { periodId: string, validFrom: IsoDate, validTo: IsoDate, physicalBeds: number, doubleBeds: number, sellableCapacity: number }
export interface EffectiveCapacity { physicalBeds: number, doubleBeds: number, sellableCapacity: number, source: CapacitySource, periodId: string | null }

/**
 * A room's beds are single or double (a double sleeps two): `doubleBeds` counts among `physicalBeds`, so it is never
 * negative and never more than the beds. 422 `DOUBLE_BEDS_EXCEED_BEDS` otherwise (the database checks it too).
 */
export function assertBedLayout(physicalBeds: number, doubleBeds: number): void {
  if (!Number.isInteger(doubleBeds) || doubleBeds < 0 || doubleBeds > physicalBeds) {
    throw new InventoryRuleError('DOUBLE_BEDS_EXCEED_BEDS', 'Double beds are counted among the beds: at most as many as the beds', 'validation')
  }
}

/** The double beds a room keeps when its bed count changes and none are given: as many as before, at most its beds. */
export function keptDoubleBeds(before: number, physicalBeds: number): number {
  return Math.min(before, physicalBeds)
}

function baseCovers(v: BaseVersion, date: IsoDate): boolean {
  const e = toEpochDay(date)
  return toEpochDay(v.validFrom) <= e && (v.validTo === null || e <= toEpochDay(v.validTo))
}

export function baseAt(versions: BaseVersion[], date: IsoDate): BaseVersion | null {
  return versions.find(v => baseCovers(v, date)) ?? null
}

export function overrideAt(overrides: CapacityOverride[], date: IsoDate): CapacityOverride | null {
  return overrides.find(o => containsDate({ from: o.validFrom, to: o.validTo }, date)) ?? null
}

/** Base configuration only (ignores seasonal overrides). null = room is not in inventory that night. */
export function baseCapacityAt(versions: BaseVersion[], date: IsoDate): { physicalBeds: number, doubleBeds: number, sellableCapacity: number } | null {
  const b = baseAt(versions, date)
  return b ? { physicalBeds: b.physicalBeds, doubleBeds: b.doubleBeds, sellableCapacity: b.sellableCapacity } : null
}

/**
 * Effective capacity on a night: a period override wins over the base version;
 * with no base version covering the night the room is not in inventory (null),
 * even if an override row exists.
 */
export function effectiveCapacityAt(versions: BaseVersion[], overrides: CapacityOverride[], date: IsoDate): EffectiveCapacity | null {
  const base = baseAt(versions, date)
  if (!base) return null
  const o = overrideAt(overrides, date)
  if (o) return { physicalBeds: o.physicalBeds, doubleBeds: o.doubleBeds, sellableCapacity: o.sellableCapacity, source: 'PERIOD_OVERRIDE', periodId: o.periodId }
  return { physicalBeds: base.physicalBeds, doubleBeds: base.doubleBeds, sellableCapacity: base.sellableCapacity, source: 'BASE', periodId: null }
}

export interface Interval { from: IsoDate, to: IsoDate | null }

/** An interval whose boundaries are already epoch days (`to: null` = open-ended). */
export interface DayInterval { from: number, to: number | null }

/**
 * Epoch-day cut points inside `[start, end]` (epoch days): `start` itself and every day at which any
 * interval starts or (the day after it) ends. The numeric core of `cutPoints` — callers that already
 * hold epoch days (see `prepareCapacity`) skip the ISO re-parse.
 */
export function cutDays(start: number, end: number, ...lists: ReadonlyArray<ReadonlyArray<DayInterval>>): number[] {
  const cuts = new Set<number>([start])
  for (const list of lists) {
    for (const i of list) {
      if (i.from > start && i.from <= end) cuts.add(i.from)
      if (i.to !== null) {
        const after = i.to + 1
        if (after > start && after <= end) cuts.add(after)
      }
    }
  }
  return [...cuts].sort((a, b) => a - b)
}

/** Epoch-day boundaries inside `range` at which any interval starts or (the day after it) ends. */
export function cutPoints(range: NightRange, intervals: Interval[]): number[] {
  return cutDays(toEpochDay(range.from), toEpochDay(range.to), intervals.map(i => ({ from: toEpochDay(i.from), to: i.to === null ? null : toEpochDay(i.to) })))
}

/**
 * A room's base versions and overrides with their dates parsed to epoch days ONCE (each ISO string is
 * validated and parsed a single time instead of once per night examined), in their original order, so
 * `capacityOnDay` answers exactly what `effectiveCapacityAt` answers for the same night.
 */
export interface PreparedCapacity {
  versions: Array<DayInterval & { version: BaseVersion }>
  overrides: Array<{ from: number, to: number, override: CapacityOverride }>
}

export function prepareCapacity(versions: BaseVersion[], overrides: CapacityOverride[]): PreparedCapacity {
  return {
    versions: versions.map(version => ({ from: toEpochDay(version.validFrom), to: version.validTo === null ? null : toEpochDay(version.validTo), version })),
    overrides: overrides.map(override => ({ from: toEpochDay(override.validFrom), to: toEpochDay(override.validTo), override })),
  }
}

/** `effectiveCapacityAt` for a prepared room and an epoch day: first covering base version, then first covering override. */
export function capacityOnDay(prepared: PreparedCapacity, day: number): EffectiveCapacity | null {
  const base = prepared.versions.find(v => v.from <= day && (v.to === null || day <= v.to))?.version
  if (!base) return null
  const o = prepared.overrides.find(x => day >= x.from && day <= x.to)?.override
  if (o) return { physicalBeds: o.physicalBeds, doubleBeds: o.doubleBeds, sellableCapacity: o.sellableCapacity, source: 'PERIOD_OVERRIDE', periodId: o.periodId }
  return { physicalBeds: base.physicalBeds, doubleBeds: base.doubleBeds, sellableCapacity: base.sellableCapacity, source: 'BASE', periodId: null }
}

const sameCapacity = (a: EffectiveCapacity, b: EffectiveCapacity) =>
  a.physicalBeds === b.physicalBeds && a.doubleBeds === b.doubleBeds && a.sellableCapacity === b.sellableCapacity && a.source === b.source && a.periodId === b.periodId

/** Run-length-encoded effective capacity over `range`; nights where the room is not in inventory produce no segment. */
export function capacitySegments(versions: BaseVersion[], overrides: CapacityOverride[], range: NightRange): CapacitySegment[] {
  const prepared = prepareCapacity(versions, overrides)
  const end = toEpochDay(range.to)
  const points = cutDays(toEpochDay(range.from), end, prepared.versions, prepared.overrides)
  const out: Array<{ from: number, to: number, cap: EffectiveCapacity }> = []
  points.forEach((s, i) => {
    const e = (points[i + 1] ?? end + 1) - 1
    const cap = capacityOnDay(prepared, s)
    if (!cap) return
    const last = out[out.length - 1]
    if (last && last.to + 1 === s && sameCapacity(last.cap, cap)) last.to = e
    else out.push({ from: s, to: e, cap })
  })
  return out.map(seg => ({ from: fromEpochDay(seg.from), to: fromEpochDay(seg.to), ...seg.cap }))
}

/**
 * The real first night of `range`'s first segment and the real last night of its last one (`lastTo: null`: it never
 * ends — an open-ended normal capacity with no later change). A window cuts only those two: every segment between
 * starts and ends inside it. `null` when the room has no segment in `range`. Computed over every boundary the room
 * has (its versions and overrides, inside or outside the window), so `overrides` must be ALL of the room's.
 */
export function segmentsExtent(versions: BaseVersion[], overrides: CapacityOverride[], range: NightRange): { firstFrom: IsoDate, lastTo: IsoDate | null } | null {
  const inWindow = capacitySegments(versions, overrides, range)
  const head = inWindow[0]
  const tail = inWindow[inWindow.length - 1]
  if (!head || !tail) return null
  const first = Math.min(toEpochDay(range.from), ...versions.map(v => toEpochDay(v.validFrom)))
  const boundaries = [
    ...versions.flatMap(v => (v.validTo === null ? [] : [toEpochDay(v.validTo)])),
    ...overrides.flatMap(o => [toEpochDay(o.validFrom), toEpochDay(o.validTo)]),
  ]
  // One night past every boundary: a segment still running there runs for ever.
  const last = Math.max(toEpochDay(range.to), ...boundaries) + 1
  const whole = capacitySegments(versions, overrides, { from: fromEpochDay(first), to: fromEpochDay(last) })
  const containing = (date: IsoDate) => whole.find(s => s.from <= date && date <= s.to)
  const start = containing(head.from)
  const end = containing(tail.to)
  if (!start || !end) return null
  return { firstFrom: start.from, lastTo: toEpochDay(end.to) === last ? null : end.to }
}

/** Lowest sellable capacity over every night of a stay; null if the room is not in inventory for the whole stay. */
export function minSellableOverStay(versions: BaseVersion[], overrides: CapacityOverride[], stay: NightRange): number | null {
  const segs = capacitySegments(versions, overrides, stay)
  if (segs.reduce((n, s) => n + rangeLength(s), 0) !== rangeLength(stay)) return null
  return Math.min(...segs.map(s => s.sellableCapacity))
}

/** Pairs of ranges that overlap — used by services to give a friendly error before the DB exclusion constraint fires. */
export function findOverlaps<T extends NightRange>(ranges: T[]): Array<[T, T]> {
  const sorted = [...ranges].sort((a, b) => toEpochDay(a.from) - toEpochDay(b.from))
  const out: Array<[T, T]> = []
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (toEpochDay(sorted[j]!.from) > toEpochDay(sorted[i]!.to)) break
      out.push([sorted[i]!, sorted[j]!])
    }
  }
  return out
}
