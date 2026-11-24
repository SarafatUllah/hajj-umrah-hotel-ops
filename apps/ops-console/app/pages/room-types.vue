<script setup lang="ts">
/** The organization's room types (§26), shared by all hotels: the list itself is `RoomTypesPanel`. */
definePageMeta({ middleware: 'auth' })
const { t } = useI18n()
const { me } = useStaffSession()
useSeoMeta({ title: () => t('roomTypes.title') })
</script>

<template>
  <div class="flex flex-col gap-4">
    <PageHeader :title="t('roomTypes.title')" :description="t('roomTypes.subtitle', { organization: me?.organization.name ?? '' })" />
    <RoomTypesPanel />
  </div>
</template>
