<script setup lang="ts">
import type { RateDto } from '@hajj/contracts/types/bookingRules'
import type { HotelSummary } from '@hajj/contracts/types/hotel'
import { sortedRates } from '../../utils/bookingRules'
import { withSaved } from '../../utils/forms'

/**
 * The prices of the room types on a floor (v7 §8, §15; shown with `rate.view`): each type's current and coming rates,
 * the same ones Booking rules → Rates lists. With `rate.manage` on an active hotel a rate is changed here (raised or
 * lowered, its season, unit or VAT) or a price added for a type, in the same rate editor, pre-filled. A rate belongs to
 * the room type across the whole hotel, so it is saved on its own, at once, not with the floor's rooms.
 */
const props = defineProps<{ hotel: HotelSummary, roomTypeIds: readonly string[] }>()
const { t } = useI18n()
const access = useAccess()
const roomTypes = useRoomTypes()
const canManage = computed(() => access.value.canInHotel('rate.manage', props.hotel.id) && props.hotel.status !== 'INACTIVE')
const rules = useBookingRules('rates', () => props.hotel.id, true)
const { list, drawerOpen, editing } = rules
const typeName = (id: string): string => roomTypes.byId(id)?.name ?? t('rules.formerType')

/** Each room type of the floor once, by name, with its rates not over yet (past seasons stay in Booking rules). */
const priced = computed(() => {
  const live = sortedRates((list.data.value ?? []).filter(rate => rate.endDate >= props.hotel.today), typeName)
  return [...new Set(props.roomTypeIds.filter(Boolean))]
    .map(id => ({ id, name: typeName(id), rates: live.filter(rate => rate.roomTypeId === id) }))
    .sort((a, b) => a.name.localeCompare(b.name))
})

/** The room type a new price is added for (chosen in the editor already). */
const addingFor = ref('')
function add(roomTypeId: string): void {
  addingFor.value = roomTypeId
  rules.edit(null)
}
function change(rate: RateDto): void {
  addingFor.value = ''
  rules.edit(rate)
}
const typeChoices = computed(() => withSaved(roomTypes.items.value, editing.value ? { value: editing.value.roomTypeId, label: typeName(editing.value.roomTypeId) } : null))
</script>

<template>
  <section class="flex flex-col gap-2" aria-labelledby="floor-prices-title">
    <div>
      <h3 id="floor-prices-title" class="font-medium">{{ t('rooms.prices.title') }}</h3>
      <p class="text-small text-(--fg-muted)">{{ t('rooms.prices.help') }}</p>
    </div>
    <div class="surface-panel overflow-hidden">
      <div v-if="list.isPending.value" class="flex flex-col gap-2 p-3"><USkeleton v-for="n in 2" :key="n" class="h-8" /></div>
      <ErrorState v-else-if="list.error.value" :error="list.error.value" @retry="list.refetch()" />
      <p v-else-if="!priced.length" class="px-3 py-2 text-small text-(--fg-muted)">{{ t('rooms.prices.noTypes') }}</p>
      <ul v-else class="divide-y divide-(--border)">
        <li v-for="type in priced" :key="type.id" class="flex flex-col gap-1 px-3 py-2">
          <div class="flex items-center justify-between gap-2">
            <bdi class="font-medium">{{ type.name }}</bdi>
            <UButton v-if="canManage" size="xs" color="primary" variant="link" icon="i-lucide-plus" :aria-label="t('rooms.prices.addFor', { type: type.name })" @click="add(type.id)">{{ t('rooms.prices.add') }}</UButton>
          </div>
          <p v-if="!type.rates.length" class="text-small text-(--fg-muted)">{{ t('rooms.prices.none') }}</p>
          <div v-for="rate in type.rates" :key="rate.id" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-small">
            <span class="flex flex-wrap items-center gap-x-1 text-(--fg-muted)">
              <span>{{ t(`rules.priceType.${rate.priceType}`) }} ·</span>
              <NightsRange :from="rate.startDate" :to="rate.endDate" :count="false" />
            </span>
            <span class="flex items-center gap-2">
              <span class="text-end">
                <MoneyText :halalas="rate.amountHalalas" />
                <span class="block text-caption text-(--fg-muted)">{{ t(`booking.priceUnit.${rate.unit}`) }} · {{ rate.vatIncluded ? t('rules.vatIncluded') : t('rules.vatExcluded') }}</span>
              </span>
              <UButton v-if="canManage" size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" :aria-label="t('rooms.prices.change', { type: type.name })" :title="t('rooms.prices.change', { type: type.name })" @click="change(rate)" />
            </span>
          </div>
        </li>
      </ul>
    </div>
    <RateDrawer
      v-if="canManage"
      v-model:open="drawerOpen"
      :hotel="hotel"
      :rate="editing"
      :room-types="typeChoices"
      :default-room-type-id="addingFor"
      :pending="rules.save.isPending.value"
      :error="rules.save.error.value"
      @submit="rules.submit"
    />
  </section>
</template>
