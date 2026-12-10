import type { FloorRoomsResult } from '@hajj/contracts/types/rooms'

/** What a floor's rooms form says once saved: the rooms added, the rooms whose type or price changed, then the rooms removed. */
const removedCount = (result: FloorRoomsResult): number => result.deleted.length + result.retired.length

export function useFloorRoomsSaved() {
  const { t } = useI18n()
  return (result: FloorRoomsResult): string => [
    result.created.length ? t('rooms.created', { count: result.created.length }, result.created.length) : '',
    result.retyped.length ? t('rooms.retyped', { count: result.retyped.length }, result.retyped.length) : '',
    result.repriced.length ? t('rooms.repriced', { count: result.repriced.length }, result.repriced.length) : '',
    removedCount(result) ? t('rooms.removed', { count: removedCount(result) }, removedCount(result)) : '',
  ].filter(Boolean).join(' ')
}
