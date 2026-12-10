<script setup lang="ts">
/**
 * A hotel's Room types tab (§23, §26): the organization's room types, the same list as their own page, so a hotel is
 * set up (floors, room types, rooms) from its own page. They are shared by all hotels, and the page says so.
 */
definePageMeta({ middleware: 'auth' })
const { t } = useI18n()
const { me } = useStaffSession()
const { hotel } = useCurrentHotel()
</script>

<template>
  <HotelFrame tab="roomTypes" :title="t('hotel.tab.roomTypes')">
    <p class="flex items-center gap-2 text-(--fg-muted)"><UIcon name="i-lucide-info" class="size-4 shrink-0" />{{ t('roomTypes.subtitle', { organization: me?.organization.name ?? '' }) }}</p>
    <RoomTypesPanel v-if="hotel" :hotel="hotel" />
  </HotelFrame>
</template>
