<script setup lang="ts">
import type { CapacityTimelineResult } from '@hajj/contracts/types/inventory'
import { type TimelinePart, timelineOf, timelineWindow } from '../../utils/inventory'

/**
 * A room's capacity over time (§29): one ribbon — "Normal", then a season, then "Normal" again — each part with Haji
 * (large) and beds (small), the change at each boundary, a season returning automatically, nights out of inventory
 * hatched, today marked. It runs in reading order (right to left in Arabic). A list on small screens. The server
 * decides every capacity. It shows twelve whole months; Earlier and Later move twelve, so views never overlap, and
 * Today comes back. Each part shows its real dates ("from 23 Nov 2026" when it never ends), never the view's edges,
 * and its change from the part before in words.
 */
const props = defineProps<{ hotelId: string, roomId: string, today: string }>()
const { t } = useI18n()
const api = useApi()
const format = useFormat()
const bedsOf = useBeds()
const step = ref(0)
const view = computed(() => timelineWindow(props.today, step.value))
const from = computed(() => view.value.from)
const to = computed(() => view.value.to)
const timeline = useApiQuery(
  () => ['room-timeline', props.hotelId, props.roomId, from.value],
  () => api<CapacityTimelineResult>(`/hotels/${props.hotelId}/rooms/${props.roomId}/capacity-timeline`, { query: { from: from.value, to: to.value } }),
)
const parts = computed(() => (timeline.data.value ? timelineOf(timeline.data.value) : []))
const labelOf = (index: number) => {
  const part = parts.value[index]!
  if (part.kind === 'GAP') return t('timeline.notInInventory')
  return part.kind === 'SEASON' ? part.seasonName ?? t('timeline.season') : t('timeline.normal')
}
/** A part's real dates: from–to, "from" a date when it never ends, "until" one when it began before what is known. */
function datesOf(part: TimelinePart): string {
  if (part.startsOn !== null && part.endsOn === null) return t('timeline.since', { date: format.date(part.startsOn) })
  if (part.startsOn === null && part.endsOn !== null) return t('timeline.until', { date: format.date(part.endsOn) })
  const first = part.startsOn ?? part.from
  const last = part.endsOn ?? part.to
  if (first === last) return format.date(first)
  // The year shows on both ends when they differ: "23 Nov – 29 Oct 2027" read as one year.
  return `${format.date(first, first.slice(0, 4) === last.slice(0, 4) ? 'short' : undefined)} – ${format.date(last)}`
}
const changeOf = (delta: number) => (delta < 0 ? t('timeline.fewer', { count: -delta }) : t('timeline.more', { count: delta }))
/** After a season, the normal capacity comes back by itself: said so, so nobody resets anything. */
const returns = (index: number) => parts.value[index]?.kind === 'NORMAL' && parts.value[index - 1]?.kind === 'SEASON'
</script>

<template>
  <section aria-labelledby="timeline-heading" class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="timeline-heading" class="text-section">{{ t('timeline.title') }}</h2>
      <div class="flex gap-1">
        <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-chevron-left" :ui="{ leadingIcon: 'rtl:-scale-x-100' }" @click="step -= 1">{{ t('timeline.earlier') }}</UButton>
        <UButton v-if="step !== 0" size="sm" color="neutral" variant="outline" @click="step = 0">{{ t('calendar.today') }}</UButton>
        <UButton size="sm" color="neutral" variant="outline" trailing-icon="i-lucide-chevron-right" :ui="{ trailingIcon: 'rtl:-scale-x-100' }" @click="step += 1">{{ t('timeline.later') }}</UButton>
      </div>
    </div>
    <ErrorState v-if="timeline.error.value" :error="timeline.error.value" @retry="timeline.refetch()" />
    <USkeleton v-else-if="timeline.isPending.value" class="h-24" />
    <template v-else>
      <p class="text-small text-(--fg-muted)">{{ t('timeline.showing', { range: format.dateRange(from, to) }) }}</p>
      <ol class="hidden overflow-x-auto md:flex" :aria-label="t('timeline.title')">
        <li
          v-for="(part, index) in parts"
          :key="part.from"
          class="flex min-w-24 flex-col gap-1 border border-(--border) p-2 text-small"
          :class="[
            part.kind === 'SEASON' ? 'border-t-[3px] border-t-(--season) bg-(--season-soft)' : part.kind === 'GAP' ? 'bg-[repeating-linear-gradient(45deg,transparent_0_6px,var(--border)_6px_7px)] text-(--fg-muted)' : 'bg-(--surface-1)',
            { 'opacity-60': part.past, 'ring-2 ring-(--primary) ring-inset': part.current },
          ]"
          :style="{ flexGrow: part.nights, flexBasis: 0 }"
        >
          <span class="truncate font-medium"><bdi>{{ labelOf(index) }}</bdi><span v-if="part.current" class="ms-1 text-(--primary)">· {{ t('timeline.now') }}</span></span>
          <template v-if="part.kind !== 'GAP'">
            <span class="text-section tabular">{{ t('capacity.haji', { count: part.sellableCapacity }) }}</span>
            <span class="tabular text-(--fg-muted)">{{ bedsOf(part.physicalBeds ?? 0, part.doubleBeds ?? 0) }}</span>
            <span v-if="part.deltaSellable" class="tabular">{{ changeOf(part.deltaSellable) }}</span>
            <span v-if="returns(index)" class="text-(--fg-muted)">{{ t('timeline.returns') }}</span>
          </template>
          <span class="mt-auto tabular text-(--fg-muted)">{{ datesOf(part) }}</span>
        </li>
      </ol>
      <ol class="flex flex-col gap-3 md:hidden">
        <li v-for="(part, index) in parts" :key="part.from" class="flex gap-3" :class="{ 'opacity-60': part.past }">
          <span class="mt-1 size-2.5 shrink-0 rounded-full" :class="part.kind === 'SEASON' ? 'bg-(--season)' : part.kind === 'GAP' ? 'border border-(--fg-muted)' : 'bg-(--fg-muted)'" aria-hidden="true" />
          <div class="flex flex-col">
            <span class="text-small text-(--fg-muted)">{{ datesOf(part) }}<template v-if="part.current"> · {{ t('timeline.now') }}</template></span>
            <span class="font-medium"><bdi>{{ labelOf(index) }}</bdi></span>
            <CapacityValue v-if="part.kind !== 'GAP'" :haji="part.sellableCapacity" :beds="part.physicalBeds" :doubles="part.doubleBeds" />
            <span v-if="returns(index)" class="text-small text-(--fg-muted)">{{ t('timeline.returns') }}</span>
          </div>
        </li>
      </ol>
    </template>
  </section>
</template>
