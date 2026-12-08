<script setup lang="ts">
import type { CapacityTimelineResult } from '@hajj/contracts/types/inventory'
import { rangeLength } from '@hajj/contracts/utils/dates'
import { type TimelinePart, partsByNight, timelineOf, timelineWindow } from '../../utils/inventory'
import { monthsOf } from '../../utils/calendar'
import { monthGrid } from '../../utils/occupancy'

/**
 * A room's capacity as a calendar (§29): six months, each night coloured by where its capacity comes from — normal,
 * a season, out of inventory, or not open yet — today ringed, each month with its Haji. Above it, in plain words, what
 * applies when: each part with its dates, its Haji and beds, its change from the part before, and that the normal
 * capacity returns by itself after a season (the key to the colours). The server decides every capacity.
 */
const props = defineProps<{ hotelId: string, roomId: string, today: string }>()
const { t, locale } = useI18n()
const api = useApi()
const format = useFormat()
const bedsOf = useBeds()
const step = ref(0)
const view = computed(() => timelineWindow(props.today, step.value))
const timeline = useApiQuery(
  () => ['room-timeline', props.hotelId, props.roomId, view.value.from],
  () => api<CapacityTimelineResult>(`/hotels/${props.hotelId}/rooms/${props.roomId}/capacity-timeline`, { query: { from: view.value.from, to: view.value.to } }),
)
const parts = computed(() => (timeline.data.value ? timelineOf(timeline.data.value) : []))
/** What the list says: every part but the nights before the room existed (the calendar shows those faded). */
const listed = computed(() => parts.value.filter(part => part.kind !== 'NOT_OPEN'))
const nights = computed(() => partsByNight(parts.value))
const months = computed(() => monthsOf(view.value.from, rangeLength(view.value)).map(({ month }) => ({ month, weeks: monthGrid(month), title: monthTitle(month), haji: hajiOf(month) })))

const weekdays = computed(() => {
  const name = new Intl.DateTimeFormat(localeTag(locale.value), { weekday: 'narrow', timeZone: 'UTC' })
  // 2027-06-06 is a Sunday: the week starts there.
  return Array.from({ length: 7 }, (_, index) => name.format(new Date(Date.UTC(2027, 5, 6 + index))))
})
function monthTitle(month: string): string {
  return new Intl.DateTimeFormat(localeTag(locale.value), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))
}
/** A month's Haji: one number, or the lowest and highest when a season changes it. */
function hajiOf(month: string): string {
  const values = [...nights.value].filter(([night, part]) => night.startsWith(month) && part.sellableCapacity !== null).map(([, part]) => part.sellableCapacity!)
  if (!values.length) return ''
  const [min, max] = [Math.min(...values), Math.max(...values)]
  return min === max ? t('capacity.haji', { count: min }) : t('timeline.hajiRange', { min, max })
}

const labelOf = (part: TimelinePart) => {
  if (part.kind === 'GAP') return t('timeline.notInInventory')
  if (part.kind === 'NOT_OPEN') return t('timeline.notOpen')
  return part.kind === 'SEASON' ? part.seasonName ?? t('timeline.season') : t('timeline.normal')
}
const TONE: Record<TimelinePart['kind'], string> = {
  NORMAL: 'bg-(--surface-2)',
  SEASON: 'bg-(--season-soft) text-(--season) font-semibold',
  GAP: 'bg-[repeating-linear-gradient(45deg,transparent_0_4px,var(--border)_4px_5px)] text-(--fg-muted)',
  NOT_OPEN: 'text-(--fg-muted) opacity-40',
}
const SWATCH: Record<TimelinePart['kind'], string> = {
  NORMAL: 'bg-(--surface-2) border border-(--border)',
  SEASON: 'bg-(--season-soft) border border-(--season)',
  GAP: 'border border-(--border) bg-[repeating-linear-gradient(45deg,transparent_0_3px,var(--border)_3px_4px)]',
  NOT_OPEN: 'border border-dashed border-(--border)',
}
function dayLabel(night: string): string {
  const part = nights.value.get(night)
  const date = format.date(night, 'long')
  if (!part || part.sellableCapacity === null) return `${date}: ${part ? labelOf(part) : t('timeline.notInInventory')}`
  return `${date}: ${t('capacity.haji', { count: part.sellableCapacity })}, ${bedsOf(part.physicalBeds ?? 0, part.doubleBeds ?? 0)} · ${labelOf(part)}`
}
/** A part's real dates: from–to, "from" a date when it never ends, "until" one when it began before what is known. */
function datesOf(part: TimelinePart): string {
  if (part.startsOn !== null && part.endsOn === null) return t('timeline.since', { date: format.date(part.startsOn) })
  if (part.startsOn === null && part.endsOn !== null) return t('timeline.until', { date: format.date(part.endsOn) })
  const first = part.startsOn ?? part.from
  const last = part.endsOn ?? part.to
  if (first === last) return format.date(first)
  return `${format.date(first, first.slice(0, 4) === last.slice(0, 4) ? 'short' : undefined)} – ${format.date(last)}`
}
const changeOf = (delta: number) => (delta < 0 ? t('timeline.fewer', { count: -delta }) : t('timeline.more', { count: delta }))
/** After a season, the normal capacity comes back by itself: said so, so nobody resets anything. */
const returns = (index: number) => listed.value[index]?.kind === 'NORMAL' && listed.value[index - 1]?.kind === 'SEASON'
</script>

<template>
  <section aria-labelledby="capacity-calendar-heading" class="surface-panel flex flex-col gap-4 p-5">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="flex flex-col gap-1">
        <h2 id="capacity-calendar-heading" class="text-section">{{ t('timeline.title') }}</h2>
        <p class="text-small text-(--fg-muted)">{{ t('timeline.help') }}</p>
      </div>
      <div class="flex gap-1">
        <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-chevron-left" :ui="{ leadingIcon: 'rtl:-scale-x-100' }" @click="step -= 1">{{ t('timeline.earlier') }}</UButton>
        <UButton v-if="step !== 0" size="sm" color="neutral" variant="outline" @click="step = 0">{{ t('calendar.today') }}</UButton>
        <UButton size="sm" color="neutral" variant="outline" trailing-icon="i-lucide-chevron-right" :ui="{ trailingIcon: 'rtl:-scale-x-100' }" @click="step += 1">{{ t('timeline.later') }}</UButton>
      </div>
    </div>
    <ErrorState v-if="timeline.error.value" :error="timeline.error.value" @retry="timeline.refetch()" />
    <USkeleton v-else-if="timeline.isPending.value" class="h-48" />
    <template v-else>
      <!-- What applies when, in words: also the key to the calendar's colours. -->
      <p v-if="!listed.length" class="text-(--fg-muted)">{{ t('timeline.notOpenInView') }}</p>
      <ul v-else class="flex flex-col gap-2">
        <li v-for="(part, index) in listed" :key="part.from" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-small" :class="{ 'opacity-60': part.past }">
          <span class="size-4 shrink-0 rounded-sm" :class="SWATCH[part.kind]" aria-hidden="true" />
          <span class="font-medium" :class="{ 'text-(--season)': part.kind === 'SEASON' }"><bdi>{{ labelOf(part) }}</bdi></span>
          <span class="tabular text-(--fg-muted)">{{ datesOf(part) }}</span>
          <CapacityValue v-if="part.sellableCapacity !== null" :haji="part.sellableCapacity" :beds="part.physicalBeds" :doubles="part.doubleBeds" />
          <span v-if="part.deltaSellable" class="tabular text-(--fg-muted)">({{ changeOf(part.deltaSellable) }})</span>
          <span v-if="returns(index)" class="text-(--fg-muted)">· {{ t('timeline.returns') }}</span>
          <UBadge v-if="part.current" size="sm" variant="subtle">{{ t('timeline.now') }}</UBadge>
        </li>
      </ul>

      <div class="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-6 gap-y-5">
        <section v-for="month in months" :key="month.month" class="flex flex-col gap-2" :aria-label="month.title">
          <div class="flex items-baseline justify-between gap-2">
            <h3 class="text-small font-medium">{{ month.title }}</h3>
            <span class="text-caption tabular text-(--fg-muted)">{{ month.haji }}</span>
          </div>
          <div class="grid grid-cols-7 gap-1" role="presentation">
            <span v-for="(name, index) in weekdays" :key="index" class="text-center text-caption text-(--fg-muted)" aria-hidden="true">{{ name }}</span>
            <template v-for="(week, w) in month.weeks" :key="w">
              <template v-for="(night, d) in week" :key="`${w}-${d}`">
                <span v-if="!night" aria-hidden="true" />
                <span
                  v-else
                  class="flex aspect-square items-center justify-center rounded-sm text-caption tabular"
                  :class="[TONE[nights.get(night)?.kind ?? 'GAP'], { 'ring-2 ring-(--primary) ring-inset font-semibold': night === today, 'opacity-50': night < today && nights.get(night)?.kind !== 'NOT_OPEN' }]"
                  :title="dayLabel(night)"
                  :aria-label="dayLabel(night)"
                  role="img"
                >{{ Number(night.slice(8)) }}</span>
              </template>
            </template>
          </div>
        </section>
      </div>
    </template>
  </section>
</template>
