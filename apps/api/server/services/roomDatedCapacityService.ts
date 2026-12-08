import type { RoomCapacityForDatesInput } from '@hajj/contracts/schemas/capacityPeriod'
import { todayInTimezone } from '@hajj/contracts/utils/dates'
import { assertOverridesChangeable, assertPeriodRange } from '../domain/inventory/capacityPeriodRules'
import { translateDbError } from '../errors/dbErrors'
import { NotFoundError } from '../errors/domainError'
import { hotelRepos, tenantRepos } from '../repositories'
import type { AuthContext } from '../security/authContext'
import { authorizeHotel } from '../security/authorize'
import { recordAudit } from './audit'
import { rethrowAsDomainError, writeOverrides } from './capacityPeriodService'

/**
 * One room's capacity for some nights only (`capacity.manage`, §28), all or nothing: the season on exactly these
 * dates is used (rooms given the same dates share it), else one is created (`SPECIAL`, named `name`); the room's own
 * capacity in it, if it had one, is replaced; then the room gets these beds and Haji there. The usual season rules
 * hold: nights not started yet (409 `PERIOD_STARTED`), in inventory on every night, no other season of this room on
 * these nights (409 `OVERRIDE_CONFLICT`), and the bookings still fit.
 */
export async function setRoomCapacityForDates(ctx: AuthContext, hotelId: string, roomId: string, input: RoomCapacityForDatesInput): Promise<{ periodId: string, periodName: string }> {
  const { hotel, scope } = await authorizeHotel(ctx, 'capacity.manage', hotelId)
  try {
    assertPeriodRange({ startDate: input.startDate, endDate: input.endDate })
  }
  catch (error) {
    rethrowAsDomainError(error)
  }

  return ctx.db.transaction(async (tx) => {
    const hotelScoped = hotelRepos(tx, scope)
    const tenant = tenantRepos(tx, ctx.scope)
    const today = todayInTimezone(hotel.timezone, ctx.now())
    if (!await hotelScoped.rooms.findById(roomId)) throw new NotFoundError('ROOM_NOT_FOUND')

    let period = await hotelScoped.capacityPeriods.findByDates(input.startDate, input.endDate, { forUpdate: true })
    if (!period) {
      try {
        period = await hotelScoped.capacityPeriods.insert({ name: input.name, kind: 'SPECIAL', startDate: input.startDate, endDate: input.endDate, notes: null })
      }
      catch (error) {
        throw translateDbError(error) ?? error
      }
      await recordAudit(tenant.audit, ctx.identity.userId, { hotelId: hotel.id, entityType: 'capacity_period', entityId: period.id, action: 'CAPACITY_PERIOD_CREATED', before: null, after: period })
    }
    try {
      assertOverridesChangeable(period, today)
    }
    catch (error) {
      rethrowAsDomainError(error)
    }

    // Setting it again replaces the room's own capacity in this season.
    const previous = (await hotelScoped.roomCapacityOverrides.findByPeriod(period.id)).filter(o => o.roomId === roomId)
    if (previous.length) {
      await hotelScoped.roomCapacityOverrides.deleteByIds(previous.map(o => o.id))
      await recordAudit(tenant.audit, ctx.identity.userId, { hotelId: hotel.id, entityType: 'capacity_period', entityId: period.id, action: 'CAPACITY_OVERRIDES_REMOVED', before: previous, after: null })
    }

    await writeOverrides(ctx, tx, { id: hotel.id, timezone: hotel.timezone }, scope, period, {
      selector: { roomIds: [roomId] },
      spec: { mode: 'ABSOLUTE', physicalBeds: input.physicalBeds, doubleBeds: input.doubleBeds, sellableCapacity: input.sellableCapacity },
      onConflict: 'FAIL',
      reason: input.reason,
    })
    return { periodId: period.id, periodName: period.name }
  })
}
