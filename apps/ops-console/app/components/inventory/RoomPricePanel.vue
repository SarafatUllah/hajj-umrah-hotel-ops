<script setup lang="ts">
import { useMutation, useQueryClient } from '@tanstack/vue-query'
import type { RateDto } from '@hajj/contracts/types/bookingRules'
import type { HotelSummary } from '@hajj/contracts/types/hotel'
import type { RoomDetail } from '@hajj/contracts/types/rooms'
import { toRiyals } from '@hajj/contracts/utils/money'
import { referenceRate } from '../../utils/inventory'

/**
 * A room's price (§28): its room type's prices from today on (Booking rules → Rates), each with what this room costs
 * — the type's price plus the room's own difference, never below zero. Tonight's price first. With `rate.manage`:
 * change the room's own difference, or set the type's price for some dates (it is split around them, so a price for
 * 1–10 January fits inside a price for the whole year). `canSetPrices` (`rate.manage`) sets a price for dates;
 * `canChangeOwn` (`room.manage` and `rate.manage`: it is saved on the room's floor) changes the room's own difference.
 */
const props = defineProps<{ hotel: HotelSummary, room: RoomDetail, canSetPrices: boolean, canChangeOwn: boolean }>()
const emit = defineEmits<{ changed: [message: string] }>()
const { t } = useI18n()
const api = useApi()
const format = useFormat()
const notify = useNotify()
const queryClient = useQueryClient()
const rates = useBookingRules('rates', () => props.hotel.id, true).list
const today = computed(() => props.hotel.today)
const typeId = computed(() => props.room.roomType.id)
/** The type's prices on tonight or later: public first, then the agencies' default, each by date. */
const upcoming = computed(() => (rates.data.value ?? [])
  .filter(rate => rate.roomTypeId === typeId.value && rate.endDate >= today.value)
  .sort((a, b) => a.priceType.localeCompare(b.priceType) * -1 || a.startDate.localeCompare(b.startDate)))
const reference = computed(() => referenceRate(rates.data.value ?? [], typeId.value, today.value))
const coversTonight = computed(() => !!reference.value && reference.value.startDate <= today.value)
// Shown only with `rate.view`, so the API sends the room's own difference here; were it ever left out (null), the
// room is shown at its type's price and its own difference cannot be changed (saving 0 would wipe the real one).
const ownKnown = computed(() => props.room.priceAdjustmentHalalas !== null)
const ownDifference = computed(() => props.room.priceAdjustmentHalalas ?? 0)
const roomPrice = (amountHalalas: number) => Math.max(0, amountHalalas + ownDifference.value)
const differenceText = computed(() => {
  const adjustment = ownDifference.value
  if (!adjustment) return t('rooms.pricePanel.sameAsType', { type: props.room.roomType.name })
  const amount = `${adjustment > 0 ? '+' : '−'}${toRiyals(Math.abs(adjustment)).toFixed(2)}`
  return t('rooms.pricePanel.differs', { amount, type: props.room.roomType.name })
})

// The room's own difference, edited in place and saved on its floor.
const editingOwn = ref(false)
const ownAdjustment = ref(0)
function editOwn(): void {
  ownAdjustment.value = ownDifference.value
  saveOwn.reset()
  editingOwn.value = true
}
const saveOwn = useMutation({
  mutationFn: () => api(`/hotels/${props.hotel.id}/floors/${props.room.floor.id}/rooms`, { method: 'PUT', body: { prices: [{ roomId: props.room.id, priceAdjustmentHalalas: ownAdjustment.value }] } }),
  onSuccess: () => {
    editingOwn.value = false
    emit('changed', t('rooms.pricePanel.ownSaved', { room: props.room.roomNumber }))
  },
})
const errorMessage = useErrorMessage()

// The type's price for some dates.
const datesOpen = ref(false)
const typeOptions = computed(() => [{ value: typeId.value, label: props.room.roomType.name }])
const setForDates = useMutation({
  mutationFn: (body: Record<string, unknown>) => api<RateDto>(`/hotels/${props.hotel.id}/rates-for-dates`, { method: 'POST', body }),
  onSuccess: async (saved) => {
    datesOpen.value = false
    notify.done(t('rooms.pricePanel.datesSaved', { type: props.room.roomType.name, range: format.dateRange(saved.startDate, saved.endDate) }))
    await queryClient.invalidateQueries({ queryKey: ['booking-rules', props.hotel.id, 'rates'] })
  },
})
function openDates(): void {
  setForDates.reset()
  datesOpen.value = true
}
const rulesLink = computed(() => `/hotels/${encodeURIComponent(props.hotel.code)}/booking-rules`)
</script>

<template>
  <section aria-labelledby="room-price-heading" class="surface-panel flex flex-col gap-4 p-5">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="flex flex-col gap-1">
        <h2 id="room-price-heading" class="text-section">{{ t('rooms.pricePanel.title') }}</h2>
        <p class="text-small text-(--fg-muted)">{{ t('rooms.pricePanel.help', { type: room.roomType.name }) }}</p>
      </div>
      <UButton v-if="canSetPrices" icon="i-lucide-plus" color="neutral" variant="outline" size="sm" @click="openDates">{{ t('rooms.pricePanel.setForDates') }}</UButton>
    </div>
    <ErrorState v-if="rates.error.value" :error="rates.error.value" @retry="rates.refetch()" />
    <USkeleton v-else-if="rates.isPending.value" class="h-24" />
    <template v-else>
      <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <template v-if="reference">
          <span class="text-subsection">{{ coversTonight ? t('rooms.pricePanel.tonight') : t('rooms.pricePanel.nextFrom', { date: format.date(reference.startDate) }) }}</span>
          <MoneyText :halalas="roomPrice(reference.amountHalalas)" class="text-section" />
          <span class="text-small text-(--fg-muted)">{{ t(`booking.priceUnit.${reference.unit}`) }}</span>
        </template>
        <span v-else class="text-(--fg-muted)">{{ t('rooms.pricePanel.none', { type: room.roomType.name }) }}</span>
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-(--surface-2) p-3 text-small">
        <span class="font-medium">{{ t('rooms.pricePanel.own') }}</span>
        <template v-if="!editingOwn">
          <span>{{ differenceText }}</span>
          <UButton v-if="canChangeOwn && ownKnown && reference" size="xs" color="neutral" variant="outline" icon="i-lucide-pencil" @click="editOwn">{{ t('rooms.pricePanel.changeOwn') }}</UButton>
        </template>
        <template v-else-if="reference">
          <RoomPriceCell :adjustment-halalas="ownAdjustment" :reference="reference" :label="t('rooms.pricePanel.own')" editable class="w-56" @change="value => ownAdjustment = value" />
          <UButton size="xs" :loading="saveOwn.isPending.value" @click="saveOwn.mutate()">{{ t('common.save') }}</UButton>
          <UButton size="xs" color="neutral" variant="ghost" :disabled="saveOwn.isPending.value" @click="editingOwn = false">{{ t('common.cancel') }}</UButton>
        </template>
        <p class="basis-full text-caption text-(--fg-muted)">{{ t('rooms.pricePanel.ownHelp') }}</p>
        <UAlert v-if="saveOwn.error.value" class="basis-full" color="error" variant="soft" icon="i-lucide-triangle-alert" :title="errorMessage(saveOwn.error.value)" role="alert" />
      </div>

      <div v-if="upcoming.length" class="overflow-x-auto">
        <table class="w-full text-small">
          <thead class="text-start text-(--fg-muted)">
            <tr>
              <th class="py-1 pe-4 text-start font-normal">{{ t('rooms.pricePanel.nights') }}</th>
              <th class="py-1 pe-4 text-start font-normal">{{ t('rooms.pricePanel.forWhom') }}</th>
              <th class="py-1 pe-4 text-end font-normal">{{ t('rooms.pricePanel.typePrice', { type: room.roomType.name }) }}</th>
              <th class="py-1 text-end font-normal">{{ t('rooms.pricePanel.thisRoom', { room: room.roomNumber }) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="rate in upcoming" :key="rate.id" class="border-t border-(--border)" :class="{ 'font-medium': rate.startDate <= today && rate.priceType === 'PUBLIC' }">
              <td class="py-2 pe-4 tabular"><NightsRange :from="rate.startDate" :to="rate.endDate" :count="false" /></td>
              <td class="py-2 pe-4">{{ t(`rules.priceType.${rate.priceType}`) }}</td>
              <td class="py-2 pe-4 text-end tabular text-(--fg-muted)"><MoneyText :halalas="rate.amountHalalas" /> <span class="text-caption">{{ t(`booking.priceUnit.${rate.unit}`) }}</span></td>
              <td class="py-2 text-end tabular"><MoneyText :halalas="roomPrice(rate.amountHalalas)" /></td>
            </tr>
          </tbody>
        </table>
      </div>
      <NuxtLink :to="rulesLink" class="self-start text-small text-(--primary) hover:underline">{{ t('rooms.pricePanel.allRates') }}</NuxtLink>
    </template>

    <RateDrawer
      v-if="canSetPrices"
      v-model:open="datesOpen"
      :hotel="hotel"
      :rate="null"
      :room-types="typeOptions"
      :default-room-type-id="typeId"
      :title="t('rooms.pricePanel.datesTitle', { type: room.roomType.name })"
      :description="t('rooms.pricePanel.datesHelp', { type: room.roomType.name, room: room.roomNumber })"
      :save-label="t('rooms.pricePanel.datesSave')"
      :pending="setForDates.isPending.value"
      :error="setForDates.error.value"
      @submit="body => setForDates.mutate(body)"
    />
  </section>
</template>
