import { describe, expect, it } from 'vitest'
import { carveRates } from '../../../../server/domain/booking/rateForDates'

describe('a price for some nights (carveRates)', () => {
  it('splits a rate covering the nights all around: cut short before, a copy after', () => {
    expect(carveRates([{ id: 'year', startDate: '2026-12-01', endDate: '2027-11-30' }], '2027-01-01', '2027-01-10')).toEqual({
      updates: [{ id: 'year', startDate: '2026-12-01', endDate: '2026-12-31' }],
      copies: [{ fromId: 'year', startDate: '2027-01-11', endDate: '2027-11-30' }],
      deletes: [],
    })
  })

  it('cuts short a rate ending inside, moves a rate starting inside, replaces one wholly inside, leaves others', () => {
    const carve = carveRates([
      { id: 'before', startDate: '2026-12-01', endDate: '2027-01-05' },
      { id: 'inside', startDate: '2027-01-06', endDate: '2027-01-07' },
      { id: 'after', startDate: '2027-01-08', endDate: '2027-02-28' },
      { id: 'other', startDate: '2027-03-01', endDate: '2027-03-31' },
    ], '2027-01-01', '2027-01-10')
    expect(carve).toEqual({
      updates: [{ id: 'before', startDate: '2026-12-01', endDate: '2026-12-31' }, { id: 'after', startDate: '2027-01-11', endDate: '2027-02-28' }],
      copies: [],
      deletes: ['inside'],
    })
  })

  it('replaces a rate on exactly the same nights', () => {
    expect(carveRates([{ id: 'same', startDate: '2027-01-01', endDate: '2027-01-10' }], '2027-01-01', '2027-01-10').deletes).toEqual(['same'])
  })
})
