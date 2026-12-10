<script setup lang="ts">
/** Beds and Haji capacity, always as two labelled numbers (§1.4): "6 Haji, 6 beds" — never one figure — with the double beds when there are some: "3 Haji, 2 beds (1 double, 1 single)". */
defineProps<{ haji: number | null | undefined, beds: number | null | undefined, doubles?: number | null }>()
const { t } = useI18n()
const bedsOf = useBeds()
</script>

<template>
  <span v-if="haji !== null && haji !== undefined" class="tabular">{{ t('capacity.pair', { haji: t('capacity.haji', { count: haji }), beds: bedsOf(beds ?? 0, doubles ?? 0) }) }}</span>
  <span v-else class="text-(--fg-muted)">—</span>
</template>
