<script setup lang="ts">
import { useMutation } from '@tanstack/vue-query'
import { roomCapacityForDatesSchema } from '@hajj/contracts/schemas/capacityPeriod'
import { changeBaseConfigSchema } from '@hajj/contracts/schemas/room'
import type { BookingMisfit } from '@hajj/contracts/types/booking'
import type { HotelSummary } from '@hajj/contracts/types/hotel'
import type { SkippedOverridePlan } from '@hajj/contracts/types/inventory'
import type { RoomDetail } from '@hajj/contracts/types/rooms'
import { addDays } from '@hajj/contracts/utils/dates'
import { heldWhile } from '../../utils/forms'

/**
 * Change a room's capacity (§28), one of two ways. From a date on: its normal capacity changes for good, today or
 * later (past nights are history; seasons keep their own numbers). Only for some dates: the room takes these beds and
 * Haji on those nights (from tomorrow), as a season on exactly those dates — shared with other rooms given the same
 * dates — and is back on its normal capacity by itself the night after. The line before saving says what becomes what.
 */
const props = defineProps<{ hotel: HotelSummary, room: RoomDetail }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ saved: [RoomDetail] }>()
const { t } = useI18n()
const api = useApi()
const format = useFormat()
const errorMessage = useErrorMessage()
const bedsOf = useBeds()
type Mode = 'PERMANENT' | 'DATES'
const form = ref({ mode: 'PERMANENT' as Mode, effectiveFrom: '', startDate: '', endDate: '', physicalBeds: 4, doubleBeds: 0, sellableCapacity: 4, reason: '' })
/** The first night a permanent change can start: today, and after the night the current capacity started. */
const earliest = computed(() => {
  const current = props.room.baseVersions.at(-1)
  const afterCurrent = current ? addDays(current.validFrom, 1) : props.hotel.today
  return afterCurrent > props.hotel.today ? afterCurrent : props.hotel.today
})
/** Capacity for some dates starts tomorrow at the earliest: a season can't change once its first night has come. */
const tomorrow = computed(() => addDays(props.hotel.today, 1))
watch(open, (isOpen) => {
  if (!isOpen) return
  save.reset()
  const base = props.room.base
  form.value = { mode: 'PERMANENT', effectiveFrom: earliest.value, startDate: tomorrow.value, endDate: '', physicalBeds: base?.physicalBeds ?? 4, doubleBeds: base?.doubleBeds ?? 0, sellableCapacity: base?.sellableCapacity ?? 4, reason: '' }
})
// A failure of one way is not shown under the other.
watch(() => form.value.mode, () => save.reset())
const modes = computed(() => (['PERMANENT', 'DATES'] as const).map(value => ({ value, label: t(`capacity.mode.${value}`), description: t(`capacity.modeHelp.${value}`) })))

const capacity = (state: typeof form.value) => ({ physicalBeds: state.physicalBeds, doubleBeds: state.doubleBeds, sellableCapacity: state.sellableCapacity, reason: state.reason.trim() || undefined })
const permanentRequest = (state: typeof form.value) => ({ effectiveFrom: state.effectiveFrom, ...capacity(state) })
// The season is named by its dates ("1 Jan – 10 Jan 2027"); an existing season on the same dates keeps its own name.
const datesRequest = (state: typeof form.value) => ({ name: state.startDate && state.endDate ? format.dateRange(state.startDate, state.endDate) : '', startDate: state.startDate, endDate: state.endDate, ...capacity(state) })
const validatePermanent = validateWith(changeBaseConfigSchema, key => t(key), permanentRequest)
const validateDates = validateWith(roomCapacityForDatesSchema, key => t(key), datesRequest)
const validate = (state: typeof form.value) => (state.mode === 'DATES' ? validateDates(state) : validatePermanent(state))

const save = useMutation({
  mutationFn: async (): Promise<RoomDetail> => {
    const base = `/hotels/${props.hotel.id}/rooms/${props.room.id}`
    if (form.value.mode === 'PERMANENT') return api<RoomDetail>(`${base}/base-config`, { method: 'POST', body: permanentRequest(form.value) })
    await api(`${base}/capacity-for-dates`, { method: 'POST', body: datesRequest(form.value) })
    return props.room
  },
  onSuccess: (room) => {
    open.value = false
    emit('saved', room)
  },
})
const misfits = computed(() => (save.error.value ? [...new Set((toApiError(save.error.value).detail<BookingMisfit[]>('bookings') ?? []).map(b => b.bookingNo))] : []))
/** Why a capacity for some dates could not be set, said for this one room. */
const failure = computed(() => {
  if (!save.error.value) return ''
  const reason = toApiError(save.error.value).detail<SkippedOverridePlan[]>('skipped')?.[0]?.reason
  return reason ? t(`capacity.datesRefused.${reason}`) : errorMessage(save.error.value)
})

const summary = computed(() => {
  const base = props.room.base
  const { mode, effectiveFrom, startDate, endDate, physicalBeds, doubleBeds, sellableCapacity } = form.value
  if (!base) return ''
  const now = { beds: bedsOf(base.physicalBeds, base.doubleBeds), haji: base.sellableCapacity }
  const next = { newBeds: bedsOf(physicalBeds, doubleBeds), newHaji: sellableCapacity }
  if (mode === 'PERMANENT') return effectiveFrom ? t('capacity.beforeAfter', { date: format.date(effectiveFrom), ...now, ...next }) : ''
  if (!startDate || !endDate || endDate < startDate) return ''
  return t('capacity.forDates', { range: format.dateRange(startDate, endDate), back: format.date(addDays(endDate, 1)), ...now, ...next })
})
</script>

<template>
  <AppSlideover v-bind="heldWhile(save.isPending.value)" v-model:open="open" resize-key="CapacityDrawer" :title="t('capacity.changeTitle', { room: room.roomNumber })" :description="t('capacity.changeHelp')">
    <template #body>
      <UForm :state="form" :validate="validate" class="flex flex-col gap-4" @submit="save.mutate()">
        <HotelStamp :hotel="hotel" />
        <UFormField name="mode"><URadioGroup v-model="form.mode" :items="modes" :legend="t('capacity.modeLabel')" variant="card" /></UFormField>
        <UFormField v-if="form.mode === 'PERMANENT'" :label="t('capacity.from')" :help="t('capacity.fromHelp')" name="effectiveFrom" required><UInput v-model="form.effectiveFrom" type="date" :min="earliest" dir="ltr" class="w-44" /></UFormField>
        <template v-else>
          <div class="grid grid-cols-2 gap-4">
            <UFormField :label="t('rules.firstNight')" name="startDate" required><UInput v-model="form.startDate" type="date" :min="tomorrow" dir="ltr" class="w-full" /></UFormField>
            <UFormField :label="t('rules.lastNight')" name="endDate" required><UInput v-model="form.endDate" type="date" :min="form.startDate || tomorrow" dir="ltr" class="w-full" /></UFormField>
          </div>
          <p class="-mt-2 text-small text-(--fg-muted)">{{ t('capacity.datesHelp') }}</p>
        </template>
        <BedsFields v-model:beds="form.physicalBeds" v-model:doubles="form.doubleBeds" v-model:haji="form.sellableCapacity" />
        <UFormField :label="t('capacity.reason')" name="reason" :hint="t('common.optional')"><UTextarea v-model="form.reason" :rows="2" :maxlength="500" class="w-full" /></UFormField>
        <p v-if="summary" class="rounded-md bg-(--surface-2) p-3 text-small" aria-live="polite">{{ summary }}</p>
        <UAlert v-if="save.error.value" color="error" variant="soft" icon="i-lucide-triangle-alert" :title="failure" :description="misfits.length ? t('settings.conflictingBookings', { list: misfits.join(', ') }) : undefined" role="alert" />
        <div class="flex gap-2">
          <UButton type="submit" :loading="save.isPending.value">{{ t('capacity.save') }}</UButton>
          <UButton color="neutral" variant="ghost" :disabled="save.isPending.value" @click="open = false">{{ t('common.cancel') }}</UButton>
        </div>
      </UForm>
    </template>
  </AppSlideover>
</template>
