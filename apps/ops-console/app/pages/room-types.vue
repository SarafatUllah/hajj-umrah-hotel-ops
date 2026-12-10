<script setup lang="ts">
/**
 * Room types live on each hotel's Room types tab (§23, §26), counted for that hotel, and the sidebar opens the
 * selected hotel's: an old link to this page opens the same, or asks which hotel first.
 */
definePageMeta({ middleware: 'auth' })
const { lastHotelCode } = useHotelScope()
await navigateTo(lastHotelCode.value ? `/hotels/${encodeURIComponent(lastHotelCode.value)}/room-types` : '/select-hotel?next=room-types', { replace: true })
</script>

<template>
  <div />
</template>
