import type { ChildSide } from '@hajj/contracts/constants/booking'
import type { PriceUnit } from '@hajj/contracts/constants/pricing'
import type { ActorKind } from '@hajj/contracts/constants/principals'
import type { StaySearchInput } from '@hajj/contracts/schemas/booking'
import { eachDate, type IsoDate } from '@hajj/contracts/utils/dates'
import type { MixRule, PlannerInput, PlannerRoom, StayHeadcount } from '../../domain/booking/allocation/planner'
import { describeStayRooms, type Stay, type StayRoom, stayNights } from '../../domain/booking/allocation/stayRooms'
import { adjustedUnitPrice, defaultUnitFor, type ExtraBedPrice, type QuoteTerms, type RateRule, unitPriceFor } from '../../domain/booking/pricing'
import { ValidationError } from '../../errors/domainError'
import { bookingRepos, hotelRepos } from '../../repositories'
import type { BookingRow, BookingSettingRow } from '../../repositories/booking'
import type { HotelScope } from '../../security/scope'
import { calendarOptionsFor } from '../calendarOptions'
import { toRateRule } from './pricingRows'

/** The database handle a repository accepts (a service may not import db/client itself). */
type Db = Parameters<typeof bookingRepos>[0]

/** Who is booking (v7 §6): an agency (its own user, or staff on its behalf), or an individual customer. */
export type Booker =
  | { kind: 'AGENCY', agencyId: string, agencyUserId: string | null, staffUserId: string | null }
  | { kind: 'INDIVIDUAL', customerId: string }

/** Who makes a change to a booking (logged on `booking_change`). */
export interface Actor { kind: ActorKind, id: string | null }

/** An existing booking's booker, as the allocation reads it (a change made by `actor`). */
export function bookerOf(row: BookingRow, actor: Actor): Booker {
  if (row.bookerType === 'INDIVIDUAL') return { kind: 'INDIVIDUAL', customerId: row.customerId! }
  return { kind: 'AGENCY', agencyId: row.agencyId!, agencyUserId: actor.kind === 'agency' ? actor.id : null, staffUserId: actor.kind === 'staff' ? actor.id : null }
}

/** The `booking_room.owner_key` of an agency's claims. */
export const agencyOwnerKey = (agencyId: string): string => `a:${agencyId}`

/** What prices a stay (v7 §8). */
export interface StayPricing { unit: PriceUnit, rates: RateRule[], quote: QuoteTerms | null, agencyDefault: boolean, extraBedPrices: ExtraBedPrice[] }

export interface StayFacts {
  /** The planner's input: the rooms that can be priced, with their ranking price. */
  planner: PlannerInput
  pricing: StayPricing
  /** Every loaded room by id. */
  rooms: ReadonlyMap<string, StayRoom>
}

/**
 * The head count as the allocator reads it; a GROUP's children and infants sit on the requested side, else the
 * default (§23 Q16) — and that side needs an adult (they never get a room of their own: 422 `CHILDREN_NEED_AN_ADULT`,
 * the rule removals and additions apply too).
 */
export function headcountOf(input: StaySearchInput, settings: Pick<BookingSettingRow, 'childDefaultSide'>): StayHeadcount {
  const childSide = input.bookingType === 'GROUP' ? (input.childSide ?? settings.childDefaultSide as ChildSide) : null
  const adultsWithChildren = childSide === 'FATHER' ? input.maleCount : input.femaleCount
  if (childSide && (input.childCount > 0 || input.infantCount > 0) && adultsWithChildren === 0) {
    throw new ValidationError('CHILDREN_NEED_AN_ADULT', `Children sleep on the ${childSide === 'FATHER' ? 'men' : 'women'}'s side, which has no adult`)
  }
  return { bookingType: input.bookingType, maleCount: input.maleCount, femaleCount: input.femaleCount, childCount: input.childCount, totalCount: input.totalCount, childSide }
}

/** A room type's price for the whole stay per unit (a person or a room), or null when some night has none. */
/** One unit's price (a person or a room) over the stay's nights for a type and a room's own difference; null = unpriced. */
function stayUnitPrice(roomTypeId: string, adjustment: number, nights: readonly IsoDate[], pricing: StayPricing): number | null {
  let total = 0
  for (const night of nights) {
    const price = unitPriceFor({ night, roomTypeId, unit: pricing.quote?.unit ?? pricing.unit, rates: pricing.rates, quote: pricing.quote, agencyDefault: pricing.agencyDefault })
    if (!price) return null
    total += adjustedUnitPrice(price, adjustment).amountHalalas
  }
  return total
}

/** The owner key of a booking's own claims: its agency's in a GROUP made by an agency (v7 §16), otherwise its own. */
export function claimsOwnerKey(row: { id: string, bookerType: string, bookingType: string, agencyId: string | null }): string {
  return row.bookerType === 'AGENCY' && row.bookingType === 'GROUP' ? agencyOwnerKey(row.agencyId!) : `b:${row.id}`
}

/**
 * The hotel's rooms for a stay (on active floors, in inventory) with their inventory, live claims, seat counts and
 * extra-bed space — what planning and every change that takes seats checks against. `roomIds` restricts it;
 * `exceptBookingId`'s claims and seats are left out (a date change plans as if it had given them up).
 */
export async function loadStayRooms(args: { db: Db, hotelScope: HotelScope, stay: Stay, roomIds?: readonly string[], exceptBookingId?: string }) {
  const nights = stayNights(args.stay)
  const repos = bookingRepos(args.db, args.hotelScope)
  const hotelScoped = hotelRepos(args.db, args.hotelScope)
  const roomIds = args.roomIds ?? null
  const except = args.exceptBookingId ?? null
  const [roomInputs, floors, allClaims, seats, policies, options] = await Promise.all([
    hotelScoped.inventoryRead.loadRoomInputs(nights, { roomIds: args.roomIds, includeBlocks: true }),
    hotelScoped.floors.list(),
    repos.inventory.liveClaims(roomIds, nights.from, nights.to),
    repos.inventory.seatsUsed(roomIds, nights, except),
    repos.extraBedPolicies.list(),
    calendarOptionsFor(hotelScoped),
  ])
  const claims = except ? allClaims.filter(c => c.bookingId !== except) : allClaims
  const levels = new Map(floors.map(f => [f.id, f.level]))
  const rooms = describeStayRooms({
    rooms: roomInputs.filter(r => levels.has(r.floorId)).map(r => ({ id: r.roomId, roomNumber: r.roomNumber, roomTypeId: r.roomTypeId, floorLevel: levels.get(r.floorId)!, priceAdjustmentHalalas: r.priceAdjustmentHalalas ?? 0, calendar: r })),
    stay: args.stay,
    claims,
    seats,
    extraBedRules: policies,
    options,
  })
  return { rooms, claims, policies }
}

/**
 * Loads what planning (or the hold re-check) needs for one hotel and stay: the rooms (on active floors, in
 * inventory) with their inventory, live claims and seat counts over the stay, the extra-bed policies, room-mix
 * rules and rates. `roomIds` restricts it to the locked rooms of a hold; the calendar options are read here too,
 * so a hold that calls this after its room locks sees any committed setting change (D-P2-22).
 */
export async function loadStayFacts(args: {
  db: Db
  hotelScope: HotelScope
  booker: Booker
  input: StaySearchInput
  headcount: StayHeadcount
  settings: Pick<BookingSettingRow, 'individualMaxRooms'>
  quote: QuoteTerms | null
  roomIds?: readonly string[]
  /** The owner whose rooms are "own" (default: the agency's, for an agency); pilgrims added to a booking pass its own. */
  ownerKey?: string | null
  /** A booking planned again on new dates: its own claims and seats are not counted (they are given up). */
  exceptBookingId?: string
}): Promise<StayFacts> {
  const stay = { checkIn: args.input.checkIn, checkOut: args.input.checkOut }
  const repos = bookingRepos(args.db, args.hotelScope)
  const [{ rooms, claims, policies }, mixRows, rateRows] = await Promise.all([
    loadStayRooms({ db: args.db, hotelScope: args.hotelScope, stay, roomIds: args.roomIds, exceptBookingId: args.exceptBookingId }),
    repos.allocationRules.list(),
    repos.rates.list(),
  ])
  const pricing: StayPricing = {
    unit: defaultUnitFor(args.input.bookingType),
    rates: rateRows.map(toRateRule),
    quote: args.quote,
    agencyDefault: args.booker.kind === 'AGENCY',
    extraBedPrices: policies.map(p => ({ roomTypeId: p.roomTypeId, amountHalalas: p.amountHalalas, vatIncluded: p.vatIncluded })),
  }
  const nightList = eachDate(stayNights(stay))
  // Each room ranks by its own price (its type's plus its difference), so the cheaper room of a type is picked first.
  const unitPrices = new Map<string, number | null>()
  const unitPriceOf = (room: { roomTypeId: string, priceAdjustmentHalalas: number }): number | null => {
    const key = `${room.roomTypeId}|${room.priceAdjustmentHalalas}`
    if (!unitPrices.has(key)) unitPrices.set(key, stayUnitPrice(room.roomTypeId, room.priceAdjustmentHalalas, nightList, pricing))
    return unitPrices.get(key)!
  }
  const perPerson = (args.quote?.unit ?? pricing.unit) === 'PER_PERSON_NIGHT'
  const priced: PlannerRoom[] = rooms.flatMap((room) => {
    const price = unitPriceOf(room)
    return price === null ? [] : [{ ...room, price: perPerson ? price * room.capacity : price }]
  })

  const ownerKey = args.ownerKey !== undefined ? args.ownerKey : args.booker.kind === 'AGENCY' ? agencyOwnerKey(args.booker.agencyId) : null
  const byId = new Map(rooms.map(r => [r.id, r]))
  const planner: PlannerInput = {
    stay,
    headcount: args.headcount,
    rooms: priced,
    ownerKey,
    // Pilgrims added to a booking pass its owner: its own rooms come first whatever its type.
    ownRoomsAnyType: args.ownerKey !== undefined,
    mixRules: mixRows.map((r): MixRule => ({ groupMin: r.groupMin, groupMax: r.groupMax, minSeats: r.minSeats, maxRooms: r.maxRooms })),
    extraBedLimits: new Map(policies.map(p => [p.roomTypeId, p.maxPerBooking])),
    maxRooms: args.booker.kind === 'INDIVIDUAL' ? args.settings.individualMaxRooms : null,
    anchorLevels: ownerKey ? [...new Set(claims.filter(c => c.ownerKey === ownerKey).map(c => byId.get(c.roomId)?.floorLevel).filter((l): l is number => l !== undefined))] : [],
  }
  return { planner, pricing, rooms: byId }
}
