<script setup lang="ts">
import { hajiForBeds } from '../../utils/inventory'

/**
 * Beds as single and double beds, and the Haji they sleep (§1.4): a double bed sleeps two, a single one. Changing the
 * beds fills in that Haji (again, each time the beds change); the Haji stays editable — extra beds, or a lower limit,
 * are the hotel's call. A room has at least one bed, so each field stops where the other is empty. `beds` is the
 * total the API keeps and `doubles` how many of them are double; field names follow the form's own (`bedsName` …).
 */
/** `describedBy`: a note the three inputs point to (`aria-describedby`), such as the room type's "defaults apply to new rooms". */
withDefaults(defineProps<{ bedsName?: string, doublesName?: string, hajiName?: string, hajiLabel?: string, describedBy?: string }>(), { bedsName: 'physicalBeds', doublesName: 'doubleBeds', hajiName: 'sellableCapacity', hajiLabel: undefined, describedBy: undefined })
const beds = defineModel<number>('beds', { required: true })
const doubles = defineModel<number>('doubles', { required: true })
const haji = defineModel<number>('haji', { required: true })
const { t } = useI18n()
const MAX_BEDS = 30
const singles = computed(() => beds.value - doubles.value)
function setBeds(nextSingles: number, nextDoubles: number): void {
  beds.value = nextSingles + nextDoubles
  doubles.value = nextDoubles
  haji.value = hajiForBeds(nextSingles, nextDoubles)
}
</script>

<template>
  <!-- Two rows, so it fits a narrow drawer: the beds side by side, then the Haji with its note across the full width
       (its input as wide as one column), rather than three squeezed columns with a long label and a thin note. -->
  <div class="grid grid-cols-2 gap-4">
    <UFormField :label="t('beds.single')" :name="bedsName" required>
      <UInputNumber :model-value="singles" :min="doubles > 0 ? 0 : 1" :max="MAX_BEDS - doubles" :aria-describedby="describedBy" class="w-full" @update:model-value="value => setBeds(value ?? 0, doubles)" />
    </UFormField>
    <UFormField :label="t('beds.double')" :name="doublesName">
      <UInputNumber :model-value="doubles" :min="singles > 0 ? 0 : 1" :max="MAX_BEDS - singles" :aria-describedby="describedBy" class="w-full" @update:model-value="value => setBeds(singles, value ?? 0)" />
    </UFormField>
    <UFormField :label="hajiLabel ?? t('capacity.hajiLabel')" :help="t('beds.hajiFilled')" :name="hajiName" required class="col-span-2">
      <UInputNumber v-model="haji" :min="0" :max="MAX_BEDS" :aria-describedby="describedBy" class="w-[calc(50%-0.5rem)]" />
    </UFormField>
  </div>
</template>
