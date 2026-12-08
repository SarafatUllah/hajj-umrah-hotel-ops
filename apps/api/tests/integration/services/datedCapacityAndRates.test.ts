import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { auditLog, capacityPeriod as capacityPeriodTable } from '@hajj/db/schema'
import type { Database } from '@hajj/db/client'
import type { Permission } from '@hajj/contracts/constants/permissions'
import type { AuthContext } from '../../../server/security/authContext'
import { trustedHotelScope, type OrganizationScope } from '../../../server/security/scope'
import { createBookingRule, listBookingRules, setRateForDates } from '../../../server/services/booking'
import { applyOverrides, createCapacityPeriod, getRoomCapacityTimeline } from '../../../server/services/capacityPeriodService'
import { setRoomCapacityForDates } from '../../../server/services/roomDatedCapacityService'
import { createRoom } from '../../../server/services/roomService'
import { makeFloor, makeHotel, makeOrg, makeRoomType } from '../../support/fixtures'
import { closeTestDb, getTestDb, truncateAllTables } from '../support/testDb'

const db = getTestDb()

afterEach(async () => {
  await truncateAllTables()
})

afterAll(async () => {
  await closeTestDb()
})

// Hotel-local today = 2026-12-08 (a UTC hotel).
const CLOCK = () => new Date('2026-12-08T12:00:00Z')

function ctxFor(scope: OrganizationScope, hotelId: string, permissions: Permission[]): AuthContext {
  return {
    identity: { userId: '00000000-0000-0000-0000-0000000000aa', organizationId: scope.organizationId, email: 'm@example.test', fullName: 'Manager' },
    authz: { permissions: new Set(permissions), allHotels: false, hotelIds: new Set([hotelId]) },
    scope,
    db: db as Database,
    now: CLOCK,
  }
}

async function setup() {
  const { scope } = await makeOrg(db)
  const hotel = await makeHotel(db, scope, { timezone: 'UTC' })
  const floor = await makeFloor(db, trustedHotelScope(scope, hotel.id))
  const roomType = await makeRoomType(db, scope, { defaultPhysicalBeds: 4, defaultSellableCapacity: 4 })
  const manager = ctxFor(scope, hotel.id, ['room.view', 'room.manage', 'capacity.manage', 'rate.view', 'rate.manage'])
  const room = (number: string) => createRoom(manager, hotel.id, { floorId: floor.id, roomTypeId: roomType.id, roomNumber: number, inServiceFrom: '2026-01-01', physicalBeds: 4, sellableCapacity: 4, features: [] })
  return { scope, hotel, roomType, manager, room }
}

const forDates = { name: '1 – 10 Jan 2027', startDate: '2027-01-01', endDate: '2027-01-10', physicalBeds: 5, sellableCapacity: 5 }

describe('a room\'s capacity for some nights only', () => {
  it('creates a season on those dates with the room in it; after them the room is back on its normal capacity', async () => {
    const env = await setup()
    const room = await env.room('102')
    const result = await setRoomCapacityForDates(env.manager, env.hotel.id, room.id, forDates)
    expect(result.periodName).toBe('1 – 10 Jan 2027')

    const timeline = await getRoomCapacityTimeline(env.manager, env.hotel.id, room.id, { from: '2026-12-25', to: '2027-01-15' })
    expect(timeline.segments.map(s => [s.from, s.to, s.sellableCapacity, s.source])).toEqual([
      ['2026-12-25', '2026-12-31', 4, 'BASE'],
      ['2027-01-01', '2027-01-10', 5, 'PERIOD_OVERRIDE'],
      ['2027-01-11', '2027-01-15', 4, 'BASE'],
    ])
    const [period] = await db.select().from(capacityPeriodTable).where(eq(capacityPeriodTable.id, result.periodId))
    expect(period).toMatchObject({ kind: 'SPECIAL', startDate: '2027-01-01', endDate: '2027-01-10' })
  })

  it('another room on the same dates shares that season; setting a room again replaces its own capacity there', async () => {
    const env = await setup()
    const [first, second] = [await env.room('101'), await env.room('102')]
    const a = await setRoomCapacityForDates(env.manager, env.hotel.id, first.id, forDates)
    const b = await setRoomCapacityForDates(env.manager, env.hotel.id, second.id, { ...forDates, name: 'ignored: the season exists' })
    expect(b).toEqual(a)

    await setRoomCapacityForDates(env.manager, env.hotel.id, first.id, { ...forDates, physicalBeds: 6, sellableCapacity: 6 })
    const timeline = await getRoomCapacityTimeline(env.manager, env.hotel.id, first.id, { from: '2027-01-01', to: '2027-01-01' })
    expect(timeline.segments[0]).toMatchObject({ sellableCapacity: 6, source: 'PERIOD_OVERRIDE' })
    expect((await db.select().from(capacityPeriodTable).where(eq(capacityPeriodTable.hotelId, env.hotel.id)))).toHaveLength(1)
  })

  it('two rooms given the same NEW dates at the same moment both succeed and share one season', async () => {
    const env = await setup()
    const [first, second] = [await env.room('101'), await env.room('102')]

    const results = await Promise.allSettled([
      setRoomCapacityForDates(env.manager, env.hotel.id, first.id, forDates),
      setRoomCapacityForDates(env.manager, env.hotel.id, second.id, forDates),
    ])

    expect(results.map(r => r.status)).toEqual(['fulfilled', 'fulfilled'])
    const periods = await db.select().from(capacityPeriodTable).where(eq(capacityPeriodTable.hotelId, env.hotel.id))
    expect(periods).toHaveLength(1)
  })

  it('refuses nights already started, and nights the room already has another season on; nothing is written', async () => {
    const env = await setup()
    const room = await env.room('102')
    await expect(setRoomCapacityForDates(env.manager, env.hotel.id, room.id, { ...forDates, startDate: '2026-12-08' })).rejects.toMatchObject({ code: 'PERIOD_STARTED', httpStatus: 409 })

    const peak = await createCapacityPeriod(env.manager, env.hotel.id, { name: 'Peak', kind: 'SPECIAL', startDate: '2026-12-20', endDate: '2027-01-05' })
    await applyOverrides(env.manager, env.hotel.id, peak.id, { selector: { roomIds: [room.id] }, spec: { mode: 'ABSOLUTE', physicalBeds: 6, sellableCapacity: 6 }, onConflict: 'FAIL' })
    await expect(setRoomCapacityForDates(env.manager, env.hotel.id, room.id, forDates)).rejects.toMatchObject({ code: 'OVERRIDE_CONFLICT', httpStatus: 409 })
    expect((await db.select().from(capacityPeriodTable).where(eq(capacityPeriodTable.hotelId, env.hotel.id))).map(p => p.name)).toEqual(['Peak'])
  })

  it('needs capacity.manage', async () => {
    const env = await setup()
    const room = await env.room('102')
    const viewer = ctxFor(env.scope, env.hotel.id, ['room.view'])
    await expect(setRoomCapacityForDates(viewer, env.hotel.id, room.id, forDates)).rejects.toMatchObject({ httpStatus: 403 })
  })
})

describe('a price for some nights', () => {
  const rate = (roomTypeId: string, overrides: Record<string, unknown> = {}) => ({ roomTypeId, priceType: 'PUBLIC' as const, unit: 'PER_PERSON_NIGHT' as const, startDate: '2026-12-01', endDate: '2027-11-30', amountHalalas: 4000, vatIncluded: true, ...overrides })

  it('fits inside a price for the whole year: that price is split around the dates, each change audited', async () => {
    const env = await setup()
    const year = await createBookingRule(env.manager, env.hotel.id, 'rates', rate(env.roomType.id))
    const peak = await setRateForDates(env.manager, env.hotel.id, rate(env.roomType.id, { startDate: '2027-01-01', endDate: '2027-01-10', amountHalalas: 5000 }))
    expect(peak).toMatchObject({ startDate: '2027-01-01', endDate: '2027-01-10', amountHalalas: 5000 })

    const rates = (await listBookingRules(env.manager, env.hotel.id, 'rates')).map(r => [r.startDate, r.endDate, r.amountHalalas]).sort()
    expect(rates).toEqual([['2026-12-01', '2026-12-31', 4000], ['2027-01-01', '2027-01-10', 5000], ['2027-01-11', '2027-11-30', 4000]])
    const yearAudit = (await db.select().from(auditLog).where(and(eq(auditLog.entityType, 'rate'), eq(auditLog.entityId, year.id)))).map(a => a.action).sort()
    expect(yearAudit).toEqual(['BOOKING_RULE_CREATED', 'BOOKING_RULE_UPDATED'])
  })

  it('leaves other units and price types alone, and replaces a price on exactly the same dates', async () => {
    const env = await setup()
    await createBookingRule(env.manager, env.hotel.id, 'rates', rate(env.roomType.id, { unit: 'PER_ROOM_NIGHT', amountHalalas: 16000 }))
    await createBookingRule(env.manager, env.hotel.id, 'rates', rate(env.roomType.id, { startDate: '2027-01-01', endDate: '2027-01-10' }))
    await setRateForDates(env.manager, env.hotel.id, rate(env.roomType.id, { startDate: '2027-01-01', endDate: '2027-01-10', amountHalalas: 5000 }))
    const rates = (await listBookingRules(env.manager, env.hotel.id, 'rates')).map(r => [r.unit, r.startDate, r.amountHalalas]).sort()
    expect(rates).toEqual([['PER_PERSON_NIGHT', '2027-01-01', 5000], ['PER_ROOM_NIGHT', '2026-12-01', 16000]])
  })

  it('two prices for the same new dates at the same moment: the second waits for the first and replaces it (no 409)', async () => {
    const env = await setup()
    const peak = (amountHalalas: number) => setRateForDates(env.manager, env.hotel.id, rate(env.roomType.id, { startDate: '2027-01-01', endDate: '2027-01-10', amountHalalas }))

    const results = await Promise.allSettled([peak(5000), peak(6000)])

    expect(results.map(r => r.status)).toEqual(['fulfilled', 'fulfilled'])
    const rates = await listBookingRules(env.manager, env.hotel.id, 'rates')
    expect(rates).toHaveLength(1)
    expect([5000, 6000]).toContain(rates[0]!.amountHalalas)
  })

  it('needs rate.manage', async () => {
    const env = await setup()
    const viewer = ctxFor(env.scope, env.hotel.id, ['rate.view'])
    await expect(setRateForDates(viewer, env.hotel.id, rate(env.roomType.id))).rejects.toMatchObject({ httpStatus: 403 })
  })
})
