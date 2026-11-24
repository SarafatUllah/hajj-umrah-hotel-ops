<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query'
import type { RoomTypeListItem } from '@hajj/contracts/types/hotel'

/**
 * A room form's room-type picker (§27), with "New room type" beside it for whoever may add one (`room.manage` with
 * all hotels, §26): the type is added without leaving the form, then chosen. Its drawer sits beside the field, not
 * in it, so its own fields never take this one's name.
 */
defineProps<{ items: Array<{ value: string, label: string }> }>()
const model = defineModel<string>({ required: true })
const { t } = useI18n()
const access = useAccess()
const notify = useNotify()
const queryClient = useQueryClient()
const canAddType = computed(() => access.value.can('room.manage') && access.value.hasAllHotels)
const adding = ref(false)
async function added(type: RoomTypeListItem): Promise<void> {
  notify.done(t('roomTypes.saved', { name: type.name }))
  await queryClient.invalidateQueries({ queryKey: ['room-types'] })
  model.value = type.id
}
</script>

<template>
  <UFormField :label="t('rooms.type')" name="roomTypeId" required>
    <USelect v-model="model" :items="items" class="w-full" />
    <!-- Under the picker, not as the label's hint: it stays there when the field shows an error. -->
    <UButton v-if="canAddType" size="xs" color="primary" variant="link" icon="i-lucide-plus" class="mt-1 px-0" @click="adding = true">{{ t('rooms.newType') }}</UButton>
  </UFormField>
  <RoomTypeDrawer v-if="canAddType" v-model:open="adding" :room-type="null" @saved="added" />
</template>
