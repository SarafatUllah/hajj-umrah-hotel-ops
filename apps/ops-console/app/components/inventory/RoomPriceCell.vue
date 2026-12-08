<script setup lang="ts">
import { toHalalas, toRiyals } from '@hajj/contracts/utils/money'
import type { ReferenceRate } from '../../utils/inventory'

/**
 * One room's price on the floor form: its room type's public rate (`reference`) plus the room's own difference, typed
 * as the room's price. What is kept is the difference, so it follows the type's price in every season, for agencies
 * and per person or per room alike. Without `editable` it is only read; without a type rate there is nothing to read
 * it against yet.
 */
const props = defineProps<{ adjustmentHalalas: number, reference: ReferenceRate | null, label: string, editable: boolean }>()
const emit = defineEmits<{ change: [adjustmentHalalas: number] }>()
const { t } = useI18n()

const priceHalalas = computed(() => (props.reference ? Math.max(0, props.reference.amountHalalas + props.adjustmentHalalas) : null))
function setPrice(riyals: number | null | undefined): void {
  if (!props.reference || typeof riyals !== 'number' || !Number.isFinite(riyals)) return
  emit('change', toHalalas(riyals) - props.reference.amountHalalas)
}
const difference = computed(() => {
  if (!props.adjustmentHalalas) return t('rooms.price.typePrice')
  const sign = props.adjustmentHalalas > 0 ? '+' : '−'
  return t('rooms.price.difference', { amount: `${sign}${toRiyals(Math.abs(props.adjustmentHalalas)).toFixed(2)}` })
})
</script>

<template>
  <div class="flex flex-col gap-1">
    <p v-if="!reference" class="pt-1.5 text-small text-(--fg-muted)">{{ t('rooms.price.none') }}</p>
    <template v-else>
      <UInputNumber
        v-if="editable"
        :model-value="toRiyals(priceHalalas ?? 0)"
        :min="0"
        :step="0.01"
        :format-options="{ minimumFractionDigits: 2, maximumFractionDigits: 2 }"
        :aria-label="label"
        size="sm"
        class="w-full"
        @update:model-value="setPrice"
      />
      <MoneyText v-else :halalas="priceHalalas ?? 0" class="pt-1.5" />
      <span class="text-caption text-(--fg-muted)">
        {{ t(`booking.priceUnit.${reference.unit}`) }} · {{ difference }}
        <button v-if="editable && adjustmentHalalas" type="button" class="underline hover:text-(--primary)" :aria-label="`${t('rooms.price.reset')}: ${label}`" @click="emit('change', 0)">{{ t('rooms.price.reset') }}</button>
      </span>
    </template>
  </div>
</template>
