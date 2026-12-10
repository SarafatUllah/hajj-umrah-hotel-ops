import { describe, expect, it } from 'vitest'
import type { Permission } from '@hajj/contracts/constants/permissions'
import { hotelTabsOf } from '../app/utils/hotelTabs'

const mayWith = (...permissions: Permission[]) => (p: Permission) => permissions.includes(p)

describe('a hotel\'s profile tabs (§23)', () => {
  it('set a hotel up from one place: floors, rooms, room types and seasonal capacity, each its own page', () => {
    const tabs = hotelTabsOf('BD-SN', mayWith('room.view', 'booking.view', 'audit.view'))
    expect(tabs.map(tab => tab.key)).toEqual(['overview', 'floors', 'rooms', 'roomTypes', 'seasons', 'settings', 'bookingRules', 'documents', 'activity'])
    expect(tabs.find(tab => tab.key === 'overview')?.to).toBe('/hotels/BD-SN')
    expect(tabs.find(tab => tab.key === 'rooms')?.to).toBe('/hotels/BD-SN/rooms')
    expect(tabs.find(tab => tab.key === 'roomTypes')?.to).toBe('/hotels/BD-SN/room-types')
    expect(tabs.find(tab => tab.key === 'seasons')?.to).toBe('/hotels/BD-SN/seasons')
  })

  it('shows an inventory tab only with room.view, booking rules only with booking.view, activity only with audit.view', () => {
    expect(hotelTabsOf('BD-SN', mayWith()).map(tab => tab.key)).toEqual(['overview', 'settings', 'documents'])
    expect(hotelTabsOf('BD-SN', mayWith('booking.view')).map(tab => tab.key)).toEqual(['overview', 'settings', 'bookingRules', 'documents'])
  })

  it('escapes the hotel code in every link', () => {
    expect(hotelTabsOf('A B', mayWith('room.view')).find(tab => tab.key === 'rooms')?.to).toBe('/hotels/A%20B/rooms')
  })
})
