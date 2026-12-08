import { describe, expect, it } from 'vitest'
import type { CapacityTimelineResult } from '@hajj/contracts/types/inventory'
import { MAX_BULK_ROOMS } from '@hajj/contracts/constants/inventory'
import { bedLayout, hajiForBeds, nextRoomNumber, referenceRate, roomNumbersFrom, roomRowProblems, signed, suggestedFirstRoomNumber, partsByNight, timelineOf, timelineWindow } from '../app/utils/inventory'

describe('numbering new rooms (§27)', () => {
  it('counts up from the first number, keeping its prefix and its width', () => {
    expect(roomNumbersFrom('401', 3)).toEqual(['401', '402', '403'])
    expect(roomNumbersFrom('A-09', 3)).toEqual(['A-09', 'A-10', 'A-11'])
    expect(roomNumbersFrom('001', 2)).toEqual(['001', '002'])
    expect(roomNumbersFrom('G', 2)).toEqual(['G1', 'G2'])
  })

  it('makes nothing for no count, and never more than the most at once', () => {
    expect(roomNumbersFrom('401', 0)).toEqual([])
    expect(roomNumbersFrom('401', Number.NaN)).toEqual([])
    expect(roomNumbersFrom('1', 999_999)).toHaveLength(MAX_BULK_ROOMS)
  })

  it('suggests the floor\'s hundreds, after the rooms it has already', () => {
    expect(suggestedFirstRoomNumber(4, 0)).toBe('401')
    expect(suggestedFirstRoomNumber(4, 3)).toBe('404')
    expect(suggestedFirstRoomNumber(0, 0)).toBe('1')
    expect(suggestedFirstRoomNumber(-1, 2)).toBe('3')
  })

  it('continues after the floor\'s highest number, keeping its prefix and width', () => {
    expect(nextRoomNumber(['201', '210', '205'])).toBe('211')
    expect(nextRoomNumber(['A-09', 'A-08'])).toBe('A-10')
    expect(nextRoomNumber(['G'])).toBeNull()
    expect(nextRoomNumber([])).toBeNull()
  })

  it('marks invalid numbers and every row of a repeated one (Arabic-Indic digits and case read as stored)', () => {
    const problems = roomRowProblems(['401', '-bad', '٤٠١', '402', 'b12', 'B12'])
    expect([...problems.invalid]).toEqual([1])
    expect([...problems.repeated].sort()).toEqual([0, 2, 4, 5])
  })
})

describe('the capacity timeline (§29)', () => {
  const result: CapacityTimelineResult = {
    range: { from: '2027-04-01', to: '2027-08-31' },
    meta: { today: '2027-04-10' },
    openedOn: '2025-01-01',
    segments: [
      { from: '2027-04-01', to: '2027-04-30', physicalBeds: 4, doubleBeds: 0, sellableCapacity: 4, source: 'BASE', periodId: null },
      { from: '2027-05-01', to: '2027-07-31', physicalBeds: 6, doubleBeds: 0, sellableCapacity: 6, source: 'PERIOD_OVERRIDE', periodId: 'p1' },
      { from: '2027-08-01', to: '2027-08-20', physicalBeds: 4, doubleBeds: 0, sellableCapacity: 4, source: 'BASE', periodId: null },
    ],
    // Normal since 2025 (before the window); retired after 20 Aug.
    extent: { firstFrom: '2025-01-01', lastTo: '2027-08-20' },
    refs: { periods: { p1: { id: 'p1', name: 'Hajj 2027', kind: 'HAJJ', startDate: '2027-05-01', endDate: '2027-07-31' } } },
  }

  it('names each part (normal or the season), its change from the part before, and a gap as out of inventory', () => {
    const parts = timelineOf(result)
    expect(parts.map(p => [p.kind, p.from, p.to, p.seasonName, p.deltaSellable])).toEqual([
      ['NORMAL', '2027-04-01', '2027-04-30', null, null],
      ['SEASON', '2027-05-01', '2027-07-31', 'Hajj 2027', 2],
      ['NORMAL', '2027-08-01', '2027-08-20', null, -2],
      ['GAP', '2027-08-21', '2027-08-31', null, null],
    ])
    expect(parts[0]).toMatchObject({ nights: 30, past: false, current: true })
  })

  it('shows each part\'s real dates, never the window\'s edges', () => {
    expect(timelineOf(result).map(p => [p.startsOn, p.endsOn])).toEqual([
      ['2025-01-01', '2027-04-30'],
      ['2027-05-01', '2027-07-31'],
      ['2027-08-01', '2027-08-20'],
      ['2027-08-21', null],
    ])
  })

  it('a room\'s normal capacity with no end reads "from" its first night in any window (room D-01)', () => {
    const now: CapacityTimelineResult = {
      range: { from: '2026-09-25', to: '2027-10-29' },
      meta: { today: '2026-11-24' },
      openedOn: '2026-11-22',
      segments: [
        { from: '2026-11-22', to: '2026-11-22', physicalBeds: 2, doubleBeds: 0, sellableCapacity: 3, source: 'BASE', periodId: null },
        { from: '2026-11-23', to: '2027-10-29', physicalBeds: 2, doubleBeds: 0, sellableCapacity: 2, source: 'BASE', periodId: null },
      ],
      extent: { firstFrom: '2026-11-22', lastTo: null },
      refs: { periods: {} },
    }
    expect(timelineOf(now).map(p => [p.kind, p.startsOn, p.endsOn, p.deltaSellable])).toEqual([
      ['NOT_OPEN', null, '2026-11-21', null],
      ['NORMAL', '2026-11-22', '2026-11-22', null],
      ['NORMAL', '2026-11-23', null, -1],
    ])
    // "Later": the window starts in March 2027; the capacity still started on 23 Nov 2026.
    const later: CapacityTimelineResult = { ...now, range: { from: '2027-03-26', to: '2028-04-28' }, segments: [{ ...now.segments[1]!, from: '2027-03-26', to: '2028-04-28' }], extent: { firstFrom: '2026-11-23', lastTo: null } }
    expect(timelineOf(later).map(p => [p.startsOn, p.endsOn])).toEqual([['2026-11-23', null]])
  })

  it('carries each part\'s double beds', () => {
    const twin: CapacityTimelineResult = {
      range: { from: '2027-01-01', to: '2027-01-31' },
      meta: { today: '2027-01-10' },
      openedOn: '2026-12-01',
      segments: [{ from: '2027-01-01', to: '2027-01-31', physicalBeds: 2, doubleBeds: 1, sellableCapacity: 3, source: 'BASE', periodId: null }],
      extent: { firstFrom: '2026-12-01', lastTo: null },
      refs: { periods: {} },
    }
    expect(timelineOf(twin)[0]).toMatchObject({ physicalBeds: 2, doubleBeds: 1, sellableCapacity: 3 })
  })
})

describe('the capacity calendar\'s view (§29)', () => {
  it('is six whole months from today\'s month; Earlier and Later move a whole view, never overlapping', () => {
    expect(timelineWindow('2026-11-24', 0)).toEqual({ from: '2026-11-01', to: '2027-04-30' })
    expect(timelineWindow('2026-11-24', 1)).toEqual({ from: '2027-05-01', to: '2027-10-31' })
    expect(timelineWindow('2026-11-24', -1)).toEqual({ from: '2026-05-01', to: '2026-10-31' })
  })

  it('crosses the year', () => {
    expect(timelineWindow('2027-01-15', -1)).toEqual({ from: '2026-07-01', to: '2026-12-31' })
  })

})

describe('the capacity calendar\'s nights', () => {
  it('a gap after the room\'s first night is out of inventory, not "not open yet" (retired, then back)', () => {
    // Back in inventory on 6 Jan: the server's extent starts there too, so only `openedOn` tells the two apart.
    const reopened: CapacityTimelineResult = {
      range: { from: '2027-01-01', to: '2027-01-10' },
      meta: { today: '2027-01-01' },
      openedOn: '2026-06-01',
      segments: [{ from: '2027-01-06', to: '2027-01-10', physicalBeds: 4, doubleBeds: 0, sellableCapacity: 4, source: 'BASE', periodId: null }],
      extent: { firstFrom: '2027-01-06', lastTo: null },
      refs: { periods: {} },
    }
    expect(timelineOf(reopened).map(p => p.kind)).toEqual(['GAP', 'NORMAL'])
  })

  it('a window wholly before the room opens is "not open yet", not out of inventory', () => {
    const later: CapacityTimelineResult = { range: { from: '2027-01-01', to: '2027-06-30' }, meta: { today: '2027-01-01' }, openedOn: '2027-09-01', segments: [], extent: null, refs: { periods: {} } }
    expect(timelineOf(later).map(p => [p.kind, p.from, p.to])).toEqual([['NOT_OPEN', '2027-01-01', '2027-06-30']])
    const retired: CapacityTimelineResult = { ...later, openedOn: '2026-01-01' }
    expect(timelineOf(retired).map(p => p.kind)).toEqual(['GAP'])
  })

  it('gives each night its part', () => {
    const nights = partsByNight(timelineOf({
      range: { from: '2027-01-01', to: '2027-01-04' },
      meta: { today: '2027-01-01' },
      openedOn: '2026-01-01',
      segments: [
        { from: '2027-01-01', to: '2027-01-02', physicalBeds: 4, doubleBeds: 0, sellableCapacity: 4, source: 'BASE', periodId: null },
        { from: '2027-01-03', to: '2027-01-04', physicalBeds: 5, doubleBeds: 0, sellableCapacity: 5, source: 'PERIOD_OVERRIDE', periodId: 'p1' },
      ],
      extent: { firstFrom: '2026-01-01', lastTo: null },
      refs: { periods: { p1: { id: 'p1', name: 'Hajj', kind: 'HAJJ', startDate: '2027-01-03', endDate: '2027-01-04' } } },
    }))
    expect([...nights].map(([night, part]) => [night, part.kind, part.sellableCapacity])).toEqual([
      ['2027-01-01', 'NORMAL', 4], ['2027-01-02', 'NORMAL', 4], ['2027-01-03', 'SEASON', 5], ['2027-01-04', 'SEASON', 5],
    ])
  })
})

describe('the Haji a bed layout sleeps (§1.4)', () => {
  it('is one per single bed and two per double bed', () => {
    expect(hajiForBeds(4, 0)).toBe(4)
    expect(hajiForBeds(1, 1)).toBe(3)
    expect(hajiForBeds(0, 2)).toBe(4)
  })

  it('a layout is said only when some beds are double: the doubles, then the singles left', () => {
    expect(bedLayout(4, 0)).toBeNull()
    expect(bedLayout(2, 1)).toEqual({ doubles: 1, singles: 1 })
    expect(bedLayout(2, 2)).toEqual({ doubles: 2, singles: 0 })
  })
})

describe('a capacity change as shown', () => {
  it('always carries its sign, and zero has none', () => {
    expect([signed(2), signed(-1), signed(0)]).toEqual(['+2', '-1', '0'])
  })
})

describe('the rate a room\'s own price is read against', () => {
  const rate = (startDate: string, endDate: string, amountHalalas: number, extra: Partial<{ roomTypeId: string, priceType: string, unit: 'PER_PERSON_NIGHT' | 'PER_ROOM_NIGHT' }> = {}) =>
    ({ roomTypeId: 'double', priceType: 'PUBLIC', unit: 'PER_ROOM_NIGHT' as const, startDate, endDate, amountHalalas, ...extra })

  it('takes today\'s public rate of the type, else the next one to start', () => {
    const rates = [rate('2027-07-01', '2027-07-31', 3000), rate('2027-05-01', '2027-06-30', 2000), rate('2027-01-01', '2027-04-30', 1000), rate('2027-05-01', '2027-06-30', 900, { priceType: 'AGENCY_DEFAULT' })]
    expect(referenceRate(rates, 'double', '2027-05-10')?.amountHalalas).toBe(2000)
    expect(referenceRate(rates, 'double', '2027-06-30')?.amountHalalas).toBe(2000)
    expect(referenceRate(rates, 'double', '2027-07-01')?.amountHalalas).toBe(3000)
    expect(referenceRate([rate('2027-07-01', '2027-07-31', 3000)], 'double', '2027-05-10')?.amountHalalas).toBe(3000)
  })

  it('none for another type or only past rates; per room before per person on the same dates', () => {
    expect(referenceRate([rate('2027-01-01', '2027-04-30', 1000)], 'double', '2027-05-10')).toBeNull()
    expect(referenceRate([rate('2027-05-01', '2027-06-30', 2000)], 'quad', '2027-05-10')).toBeNull()
    expect(referenceRate([rate('2027-05-01', '2027-06-30', 500, { unit: 'PER_PERSON_NIGHT' }), rate('2027-05-01', '2027-06-30', 2000)], 'double', '2027-05-10')?.amountHalalas).toBe(2000)
  })
})
