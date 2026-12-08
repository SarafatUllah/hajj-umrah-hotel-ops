import { addDays, type IsoDate } from '@hajj/contracts/utils/dates'

/** The dates of a stored rate (inclusive nights), with its id. */
export interface DatedRate { id: string, startDate: IsoDate, endDate: IsoDate }

/** What setting a price for some nights does to the rates already covering any of them. */
export interface RateCarve {
  /** Rates moved to keep only their nights outside the new dates (one end changed). */
  updates: Array<{ id: string, startDate: IsoDate, endDate: IsoDate }>
  /** The part after the new dates of a rate that covered them all around: a copy of that rate on these nights. */
  copies: Array<{ fromId: string, startDate: IsoDate, endDate: IsoDate }>
  /** Rates wholly inside the new dates, replaced. */
  deletes: string[]
}

/**
 * A price for `from`–`to` (v7 §8) over the rates of the same room type, price type and unit: each rate keeps its
 * nights outside those dates — cut short before them, moved to start after them, or (covering them all around) cut
 * short with a copy after them — and a rate wholly inside them goes. Rates on other nights are untouched.
 */
export function carveRates(rates: readonly DatedRate[], from: IsoDate, to: IsoDate): RateCarve {
  const carve: RateCarve = { updates: [], copies: [], deletes: [] }
  for (const rate of rates) {
    if (rate.endDate < from || rate.startDate > to) continue
    const keepsBefore = rate.startDate < from
    const keepsAfter = rate.endDate > to
    if (!keepsBefore && !keepsAfter) carve.deletes.push(rate.id)
    else if (keepsBefore) {
      carve.updates.push({ id: rate.id, startDate: rate.startDate, endDate: addDays(from, -1) })
      if (keepsAfter) carve.copies.push({ fromId: rate.id, startDate: addDays(to, 1), endDate: rate.endDate })
    }
    else carve.updates.push({ id: rate.id, startDate: addDays(to, 1), endDate: rate.endDate })
  }
  return carve
}
