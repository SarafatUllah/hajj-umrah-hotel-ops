import type { Permission } from '@hajj/contracts/constants/permissions'

/**
 * A hotel's profile tabs (§23), in order. Each is its own page, so it can be bookmarked and the back button works.
 * The inventory ones (floors, rooms, room types, seasonal capacity) let a hotel be set up from its own page; the
 * same pages stay in the sidebar too. Room types are the organization's, shared by all its hotels.
 */
export type ProfileTab = 'overview' | 'floors' | 'rooms' | 'roomTypes' | 'seasons' | 'settings' | 'bookingRules' | 'documents' | 'activity'

export interface ProfileTabLink { key: ProfileTab, to: string }

const TABS: ReadonlyArray<{ key: ProfileTab, path: string, permission?: Permission }> = [
  { key: 'overview', path: '' },
  { key: 'floors', path: 'floors', permission: 'room.view' },
  { key: 'rooms', path: 'rooms', permission: 'room.view' },
  { key: 'roomTypes', path: 'room-types', permission: 'room.view' },
  { key: 'seasons', path: 'seasons', permission: 'room.view' },
  { key: 'settings', path: 'settings' },
  { key: 'bookingRules', path: 'booking-rules', permission: 'booking.view' },
  { key: 'documents', path: 'documents' },
  { key: 'activity', path: 'activity', permission: 'audit.view' },
]

/** The tabs this user may open at this hotel (`may`: a permission there), each with its link. */
export function hotelTabsOf(code: string, may: (permission: Permission) => boolean): ProfileTabLink[] {
  const base = `/hotels/${encodeURIComponent(code)}`
  return TABS
    .filter(tab => !tab.permission || may(tab.permission))
    .map(tab => ({ key: tab.key, to: tab.path ? `${base}/${tab.path}` : base }))
}
