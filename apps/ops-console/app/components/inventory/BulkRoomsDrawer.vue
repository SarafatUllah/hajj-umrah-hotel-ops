<script setup lang="ts">
import { useMutation, useQueryClient } from '@tanstack/vue-query'
import { MAX_BULK_ROOMS, MAX_ROOMS_PER_PAGE } from '@hajj/contracts/constants/inventory'
import { updateFloorRoomsSchema } from '@hajj/contracts/schemas/room'
import type { HotelSummary, RoomTypeListItem } from '@hajj/contracts/types/hotel'
import type { FloorRoomsResult, RoomListItem, RoomListPage } from '@hajj/contracts/types/rooms'
import { normalizeRoomNumber } from '@hajj/contracts/utils/roomNumber'
import { nextRoomNumber, referenceRate, roomNumbersFrom, roomRowProblems, suggestedFirstRoomNumber } from '../../utils/inventory'
import { heldWhile } from '../../utils/forms'

/**
 * A floor's rooms (§27): the rooms it has already, listed first, then new ones below them. "Rooms on this floor" starts
 * at what the floor has; raising it adds rows, numbered on from the floor's highest number (the floor's hundreds on an
 * empty floor), each with its own room type. An existing room can be given another type (with `capacity.manage`):
 * it takes that type's beds and Haji from today, earlier nights kept. A room can be removed: one not open yet is
 * deleted (its number free again), any other leaves inventory from today. With the rates in view, each room shows its
 * price (its type's public rate plus its own difference, `rate.manage` to change it). Saved all or nothing: numbers that exist
 * already (retired rooms included: numbers are never reused) are marked, and nothing is saved.
 */
const props = defineProps<{ hotel: HotelSummary, floorId?: string }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ saved: [FloorRoomsResult] }>()
const { t } = useI18n()
const api = useApi()
const access = useAccess()
const notify = useNotify()
const queryClient = useQueryClient()
const errorMessage = useErrorMessage()
const floors = useFloors(() => props.hotel.id)
const types = useRoomTypes()
const bedsOf = useBeds()

interface RoomRow { number: string, roomTypeId: string, priceAdjustmentHalalas: number }
/** An empty floor starts with this many rows; a floor with rooms starts with none new. */
const EMPTY_FLOOR_COUNT = 10
// Opened from a floor (§25), that floor is already chosen.
const form = ref({ floorId: props.floorId ?? '', inServiceFrom: props.hotel.today, count: EMPTY_FLOOR_COUNT, first: '' })
const rows = ref<RoomRow[]>([])
const typeForAll = ref('')
/** Existing rooms given another type: room id → the new type id. */
const retypes = ref<Record<string, string>>({})
/** Existing rooms to take away (ids). */
const removals = ref<string[]>([])
/** Existing rooms given their own price: room id → the new difference from their type's price. */
const priceChanges = ref<Record<string, number>>({})

/** Each room's price is shown against its type's rate (`rate.view`), and set with `rate.manage` on an active hotel. */
const seesPrices = computed(() => access.value.canInHotel('rate.view', props.hotel.id))
const setsPrices = computed(() => seesPrices.value && access.value.canInHotel('rate.manage', props.hotel.id) && props.hotel.status !== 'INACTIVE')
const rates = useBookingRules('rates', () => props.hotel.id, () => open.value && seesPrices.value).list
const referenceOf = (roomTypeId: string) => (roomTypeId ? referenceRate(rates.data.value ?? [], roomTypeId, props.hotel.today) : null)
const rowGrid = computed(() => (seesPrices.value ? 'grid-cols-[2.5rem_minmax(0,0.8fr)_minmax(0,1.4fr)_minmax(0,1.2fr)_2rem]' : 'grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1.6fr)_2rem]'))

/** Every room ever on the floor, every page of them (retired ones too: their numbers are taken for good). */
const floorRooms = useApiQuery(
  () => ['floor-rooms', props.hotel.id, form.value.floorId],
  async () => {
    const all: RoomListItem[] = []
    for (let page = 1; ; page += 1) {
      const result = await api<RoomListPage>(`/hotels/${props.hotel.id}/rooms`, { query: { floorId: form.value.floorId, inventory: 'ALL', page, pageSize: MAX_ROOMS_PER_PAGE } })
      all.push(...result.items)
      if (all.length >= result.total || !result.items.length) return all
    }
  },
  { enabled: computed(() => open.value && !!form.value.floorId) },
)
const isRetired = (room: RoomListItem): boolean => room.lifecycle.lastNight !== null && room.lifecycle.lastNight < props.hotel.today
/** The rooms on the floor now or from a later date, by number; retired ones are gone from it. */
const existing = computed(() => (floorRooms.data.value ?? []).filter(room => !isRetired(room)).sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true })))
const loadingExisting = computed(() => !!form.value.floorId && floorRooms.isPending.value)
const isUpdate = computed(() => existing.value.length > 0)
const isRemoved = (room: RoomListItem): boolean => removals.value.includes(room.id)
/** The existing rooms the floor keeps: "Rooms on this floor" never goes below them (remove one with its bin). */
const keptCount = computed(() => existing.value.length - removals.value.length)
const minCount = computed(() => (isUpdate.value ? keptCount.value : 1))
const maxCount = computed(() => existing.value.length + MAX_BULK_ROOMS)
/** Changing a type changes the room's capacity, so it needs `capacity.manage` too. */
const canRetype = computed(() => access.value.canInHotel('capacity.manage', props.hotel.id))
/** A room due to leave inventory keeps its type here (reactivating or its own page is the way). */
const isLeaving = (room: RoomListItem): boolean => room.lifecycle.lastNight !== null
const typeOf = (room: RoomListItem): string => retypes.value[room.id] ?? room.roomType.id
function retype(room: RoomListItem, roomTypeId: string): void {
  const { [room.id]: _previous, ...others } = retypes.value
  retypes.value = roomTypeId && roomTypeId !== room.roomType.id ? { ...others, [room.id]: roomTypeId } : others
}
const adjustmentOf = (room: RoomListItem): number => priceChanges.value[room.id] ?? room.priceAdjustmentHalalas ?? 0
function setPrice(room: RoomListItem, adjustment: number): void {
  const { [room.id]: _previous, ...others } = priceChanges.value
  priceChanges.value = adjustment === (room.priceAdjustmentHalalas ?? 0) ? others : { ...others, [room.id]: adjustment }
}
const priceList = computed(() => existing.value.filter(room => priceChanges.value[room.id] !== undefined && !isRemoved(room)).map(room => ({ roomId: room.id, priceAdjustmentHalalas: priceChanges.value[room.id]! })))
/** Removing a room drops any type or price change for it; the count follows, the new rows stay as they are. */
function toggleRemoval(room: RoomListItem): void {
  const removing = !isRemoved(room)
  const { [room.id]: _dropped, ...others } = retypes.value
  retypes.value = removing ? others : retypes.value
  const { [room.id]: _droppedPrice, ...otherPrices } = priceChanges.value
  priceChanges.value = removing ? otherPrices : priceChanges.value
  removals.value = removing ? [...removals.value, room.id] : removals.value.filter(id => id !== room.id)
  form.value = { ...form.value, count: form.value.count + (removing ? -1 : 1) }
}
/** Not open yet (first night today or later): the API deletes it outright when nothing uses it. */
const opensLater = (room: RoomListItem): boolean => room.lifecycle.inServiceFrom >= props.hotel.today
const retypeList = computed(() => existing.value.filter(room => retypes.value[room.id]).map(room => ({ roomId: room.id, roomTypeId: retypes.value[room.id]! })))

/** Where new rooms start: after the floor's highest number, or the floor's hundreds when it has none. */
function suggestedFirst(): string {
  const taken = (floorRooms.data.value ?? []).map(room => room.roomNumber)
  const after = nextRoomNumber(taken)
  if (after) return after
  const floor = floors.data.value?.find(f => f.id === form.value.floorId)
  return floor ? suggestedFirstRoomNumber(floor.level, floor.roomCount) : '1'
}
/** The new rows for this many new rooms from the first number, each keeping the type it had. */
function renumber(): void {
  const size = Math.max(0, form.value.count - keptCount.value)
  rows.value = roomNumbersFrom(form.value.first, size)
    .map((number, index) => ({ number, roomTypeId: rows.value[index]?.roomTypeId || typeForAll.value, priceAdjustmentHalalas: rows.value[index]?.priceAdjustmentHalalas ?? 0 }))
}
/** Start again from what the floor has: no new rows on a floor with rooms, ten on an empty one. */
function startFromFloor(): void {
  save.reset()
  typeForAll.value = ''
  retypes.value = {}
  removals.value = []
  priceChanges.value = {}
  rows.value = []
  form.value = { ...form.value, count: isUpdate.value ? existing.value.length : EMPTY_FLOOR_COUNT, first: suggestedFirst() }
  renumber()
}

watch(open, (isOpen) => {
  if (!isOpen) return
  form.value = { floorId: props.floorId ?? '', inServiceFrom: props.hotel.today, count: EMPTY_FLOOR_COUNT, first: '' }
  startFromFloor()
})
// Another floor, or its rooms (or the floors) arriving: start from what that floor has.
watch([() => form.value.floorId, () => floorRooms.data.value, () => floors.data.value], () => { if (open.value && !save.isPending.value) startFromFloor() })
function setFirst(value: string): void {
  form.value = { ...form.value, first: value.trim() }
  renumber()
}
// More or fewer rooms: the new rows already there keep their numbers (edited ones included) and types; more count on.
function setCount(value: number | null | undefined): void {
  const count = Math.max(minCount.value, Math.min(Math.trunc(value ?? 0) || 0, maxCount.value))
  form.value = { ...form.value, count }
  const size = count - keptCount.value
  const kept = rows.value.slice(0, size)
  const last = kept.at(-1)
  const more = size - kept.length
  const added = more <= 0 ? [] : last ? roomNumbersFrom(last.number, more + 1).slice(1) : roomNumbersFrom(form.value.first, more)
  rows.value = [...kept, ...added.map(number => ({ number, roomTypeId: typeForAll.value, priceAdjustmentHalalas: 0 }))]
}
/** Drops one new row; the rows after it keep their numbers. */
function dropRow(index: number): void {
  rows.value = rows.value.filter((_row, i) => i !== index)
  form.value = { ...form.value, count: form.value.count - 1 }
}
function setAllTypes(roomTypeId: string): void {
  typeForAll.value = roomTypeId
  rows.value = rows.value.map(row => ({ ...row, roomTypeId }))
}
function setRow(index: number, patch: Partial<RoomRow>): void {
  rows.value = rows.value.map((row, i) => (i === index ? { ...row, ...patch } : row))
}

const canAddType = computed(() => access.value.can('room.manage') && access.value.hasAllHotels)
const addingType = ref(false)
async function typeAdded(type: RoomTypeListItem): Promise<void> {
  notify.done(t('roomTypes.saved', { name: type.name }))
  await queryClient.invalidateQueries({ queryKey: ['room-types'] })
}
/** What a room sleeps (its beds, then its Haji). */
function sleeps(beds: number, doubles: number, haji: number): string {
  return `${bedsOf(beds, doubles)} · ${t('capacity.haji', { count: haji })}`
}
/** The type choices for an existing room: the active types, and its own even if no longer offered. */
function typeChoices(room: RoomListItem): Array<{ value: string, label: string }> {
  const items = types.items.value
  return items.some(item => item.value === room.roomType.id) ? items : [{ value: room.roomType.id, label: room.roomType.name }, ...items]
}
function typeHint(roomTypeId: string): string | undefined {
  const type = types.byId(roomTypeId)
  return type ? sleeps(type.defaultPhysicalBeds, type.defaultDoubleBeds, type.defaultSellableCapacity) : undefined
}

function request(state: typeof form.value) {
  const add = rows.value.map(row => ({ number: row.number, roomTypeId: row.roomTypeId, ...(row.priceAdjustmentHalalas ? { priceAdjustmentHalalas: row.priceAdjustmentHalalas } : {}) }))
  return {
    ...(add.length ? { inServiceFrom: state.inServiceFrom, add } : {}),
    ...(retypeList.value.length ? { retype: retypeList.value } : {}),
    ...(removals.value.length ? { remove: removals.value } : {}),
    ...(priceList.value.length ? { prices: priceList.value } : {}),
  }
}
const validate = validateWith(updateFloorRoomsSchema, key => t(key), request)
const save = useMutation({
  mutationFn: () => api<FloorRoomsResult>(`/hotels/${props.hotel.id}/floors/${form.value.floorId}/rooms`, { method: 'PUT', body: request(form.value) }),
  // The panel stays open on the floor as saved (closed by its close button or a click outside): its rooms are read
  // again and the form starts from them, so more changes can follow.
  onSuccess: async (result) => {
    emit('saved', result)
    await queryClient.invalidateQueries({ queryKey: ['floor-rooms', props.hotel.id, form.value.floorId] })
    startFromFloor()
  },
})
/** Numbers the API refused: already used at this hotel (409) or repeated in the request (422). */
const refused = computed<string[]>(() => {
  if (!save.error.value) return []
  const error = toApiError(save.error.value)
  return error.detail<string[]>('conflicts') ?? error.detail<string[]>('duplicates') ?? []
})
// The rooms changed: what the API refused before no longer applies.
watch([rows, retypes, removals, priceChanges], () => { if (save.error.value) save.reset() }, { deep: true })

/** A new number is checked against the other new rows and every number the floor has had. */
const takenOnFloor = computed(() => new Set((floorRooms.data.value ?? []).map(room => room.roomNumber)))
const problems = computed(() => roomRowProblems(rows.value.map(row => row.number)))
function isTaken(number: string): boolean {
  const normalized = normalizeRoomNumber(number) ?? number
  return takenOnFloor.value.has(normalized) || refused.value.includes(normalized)
}
const numberError = (index: number): boolean => problems.value.invalid.has(index) || problems.value.repeated.has(index) || isTaken(rows.value[index]?.number ?? '')
const invalidNumbers = computed(() => [...problems.value.invalid].map(i => rows.value[i]?.number || '—'))
const repeatedNumbers = computed(() => [...new Set([...problems.value.repeated].map(i => normalizeRoomNumber(rows.value[i]?.number ?? '')))])
const takenNumbers = computed(() => rows.value.map(row => row.number).filter(number => takenOnFloor.value.has(normalizeRoomNumber(number) ?? number)))
const typesMissing = computed(() => rows.value.filter(row => !row.roomTypeId).length)
const changes = computed(() => rows.value.length + retypeList.value.length + removals.value.length + priceList.value.length)
const canSave = computed(() => changes.value > 0 && !loadingExisting.value && !problems.value.invalid.size && !problems.value.repeated.size && !takenNumbers.value.length && !typesMissing.value && !!form.value.floorId)
const submitLabel = computed(() => {
  if (!isUpdate.value) return t('rooms.createMany', { count: rows.value.length }, rows.value.length)
  return retypeList.value.length || removals.value.length || priceList.value.length ? t('rooms.saveFloor', { count: changes.value }, changes.value) : t('rooms.addNew', { count: rows.value.length }, rows.value.length)
})
const title = computed(() => (isUpdate.value ? t('rooms.updateMany') : t('rooms.addMany')))
/** Prices are shown for every type the floor will have: kept rooms (with any new type) and new rows. */
const floorTypeIds = computed(() => [...existing.value.filter(room => !isRemoved(room)).map(typeOf), ...rows.value.map(row => row.roomTypeId)])
</script>

<template>
  <AppSlideover v-bind="heldWhile(save.isPending.value)" v-model:open="open" resize-key="BulkRoomsDrawer" :title="title" :description="isUpdate ? t('rooms.updateManyHelp') : t('rooms.addManyHelp')" :ui="{ content: 'max-w-3xl' }">
    <template #body>
      <UForm :state="form" :validate="validate" class="flex flex-col gap-4" @submit="save.mutate()">
        <HotelStamp :hotel="hotel" />
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField :label="t('rooms.floor')" name="floorId" required><USelect v-model="form.floorId" :items="floors.items.value" class="w-full" /></UFormField>
          <UFormField :label="t('rooms.inServiceFrom')" :help="isUpdate ? t('rooms.inServiceFromNew') : undefined" name="inServiceFrom" required><UInput v-model="form.inServiceFrom" type="date" dir="ltr" class="w-full" /></UFormField>
          <UFormField :label="t('rooms.roomsOnFloor')" :help="isUpdate ? t('rooms.roomsOnFloorHelp', { count: existing.length }, existing.length) : t('rooms.howManyHelp', { max: MAX_BULK_ROOMS })" name="count" required>
            <UInputNumber :model-value="form.count" :min="minCount" :max="maxCount" :disabled="loadingExisting" class="w-full" @update:model-value="setCount" />
          </UFormField>
          <UFormField :label="isUpdate ? t('rooms.nextNumber') : t('rooms.firstNumber')" :help="t('rooms.firstNumberHelp')" name="first" required>
            <UInput :model-value="form.first" dir="ltr" maxlength="20" :disabled="loadingExisting" class="w-full" @update:model-value="value => setFirst(String(value ?? ''))" />
          </UFormField>
        </div>

        <section class="flex flex-col gap-2" :aria-label="title">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <UFormField :label="isUpdate ? t('rooms.typeForAllNew') : t('rooms.typeForAll')" name="typeForAll" class="min-w-56">
              <USelect :model-value="typeForAll" :items="types.items.value" :placeholder="t('rooms.chooseType')" :disabled="!rows.length" class="w-full" @update:model-value="value => setAllTypes(String(value ?? ''))" />
            </UFormField>
            <UButton v-if="canAddType" size="sm" color="primary" variant="link" icon="i-lucide-plus" @click="addingType = true">{{ t('rooms.newType') }}</UButton>
          </div>
          <div class="surface-panel overflow-hidden">
            <div :class="rowGrid" class="grid gap-3 border-b border-(--border) px-3 py-2 text-small font-medium text-(--fg-muted)" aria-hidden="true">
              <span>#</span><span>{{ t('rooms.number') }}</span><span>{{ t('rooms.type') }}</span><span v-if="seesPrices">{{ t('rooms.price.title') }}</span><span />
            </div>
            <div v-if="loadingExisting" class="flex flex-col gap-2 p-3"><USkeleton v-for="n in 3" :key="n" class="h-8" /></div>
            <ErrorState v-else-if="floorRooms.error.value" :error="floorRooms.error.value" @retry="floorRooms.refetch()" />
            <ol v-else class="max-h-[50vh] overflow-y-auto">
              <!-- The floor's rooms as they are: read here, changed from each room's own page. -->
              <li v-for="(room, index) in existing" :key="room.id" class="grid items-start gap-3 border-b border-(--border) px-3 py-2" :class="[rowGrid, isRemoved(room) ? 'bg-(--danger-soft,var(--surface-2))' : retypes[room.id] || priceChanges[room.id] !== undefined ? 'bg-(--primary-soft,var(--surface-2))' : 'bg-(--surface-2)']">
                <span class="flex flex-col pt-1.5 text-small">
                  <span class="tabular text-(--fg-muted)">{{ index + 1 }}</span>
                  <UBadge v-if="retypes[room.id] || priceChanges[room.id] !== undefined" size="sm" color="warning" variant="soft" class="mt-1 w-fit">{{ t('rooms.changed') }}</UBadge>
                </span>
                <span class="tabular pt-1.5 font-medium" :class="{ 'text-(--fg-muted) line-through': isRemoved(room) }" dir="ltr">{{ room.roomNumber }}</span>
                <span v-if="isRemoved(room)" class="flex flex-col gap-1 pt-1.5">
                  <UBadge size="sm" color="error" variant="soft" class="w-fit">{{ t('rooms.willRemove') }}</UBadge>
                  <span class="text-small text-(--fg-muted)">{{ opensLater(room) ? t('rooms.removeNotOpen') : t('rooms.removeFromToday') }}</span>
                </span>
                <UFormField v-else-if="canRetype && !isLeaving(room)" :name="`retype.${room.id}`" :help="retypes[room.id] ? t('rooms.retypeFromToday', { sleeps: typeHint(retypes[room.id]!) ?? '' }) : room.base ? sleeps(room.base.physicalBeds, room.base.doubleBeds, room.base.sellableCapacity) : undefined">
                  <USelect :model-value="typeOf(room)" :items="typeChoices(room)" :aria-label="`${t('rooms.type')} ${room.roomNumber}`" class="w-full" @update:model-value="value => retype(room, String(value ?? ''))" />
                </UFormField>
                <span v-else class="flex flex-col pt-1.5">
                  <span><bdi>{{ room.roomType.name }}</bdi></span>
                  <span v-if="room.base" class="text-small text-(--fg-muted)">{{ sleeps(room.base.physicalBeds, room.base.doubleBeds, room.base.sellableCapacity) }}</span>
                  <span v-if="isLeaving(room)" class="text-small text-(--fg-muted)">{{ t('rooms.leavingKeepsType') }}</span>
                </span>
                <span v-if="seesPrices && isRemoved(room)" />
                <RoomPriceCell v-else-if="seesPrices" :adjustment-halalas="adjustmentOf(room)" :reference="referenceOf(typeOf(room))" :label="`${t('rooms.price.title')} ${room.roomNumber}`" :editable="setsPrices && !isLeaving(room)" @change="value => setPrice(room, value)" />
                <UButton
                  v-if="!isLeaving(room)"
                  size="sm"
                  :color="isRemoved(room) ? 'neutral' : 'error'"
                  variant="ghost"
                  :icon="isRemoved(room) ? 'i-lucide-undo-2' : 'i-lucide-trash-2'"
                  :aria-label="isRemoved(room) ? t('rooms.undoRemove', { number: room.roomNumber }) : t('rooms.removeRoom', { number: room.roomNumber })"
                  :title="isRemoved(room) ? t('rooms.undoRemove', { number: room.roomNumber }) : t('rooms.removeRoom', { number: room.roomNumber })"
                  @click="toggleRemoval(room)"
                />
              </li>
              <li v-for="(row, index) in rows" :key="`new-${index}`" :class="rowGrid" class="grid items-start gap-3 border-b border-(--border) px-3 py-2 last:border-b-0">
                <span class="flex flex-col pt-1.5 text-small">
                  <span class="tabular text-(--fg-muted)">{{ existing.length + index + 1 }}</span>
                  <UBadge v-if="isUpdate" size="sm" color="primary" variant="soft" class="mt-1 w-fit">{{ t('rooms.newRoom') }}</UBadge>
                </span>
                <UFormField :name="`rooms.${index}.number`">
                  <UInput :model-value="row.number" dir="ltr" maxlength="20" :color="numberError(index) ? 'error' : undefined" :highlight="numberError(index)" :aria-invalid="numberError(index) || undefined" :aria-label="`${t('rooms.number')} ${existing.length + index + 1}`" class="w-full" @update:model-value="value => setRow(index, { number: String(value ?? '') })" />
                </UFormField>
                <UFormField :name="`rooms.${index}.roomTypeId`" :help="typeHint(row.roomTypeId)">
                  <USelect :model-value="row.roomTypeId" :items="types.items.value" :placeholder="t('rooms.chooseType')" :aria-label="`${t('rooms.type')} ${row.number}`" class="w-full" @update:model-value="value => setRow(index, { roomTypeId: String(value ?? '') })" />
                </UFormField>
                <RoomPriceCell v-if="seesPrices" :adjustment-halalas="row.priceAdjustmentHalalas" :reference="referenceOf(row.roomTypeId)" :label="`${t('rooms.price.title')} ${row.number}`" :editable="setsPrices" @change="value => setRow(index, { priceAdjustmentHalalas: value })" />
                <UButton v-if="isUpdate || rows.length > 1" size="sm" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="t('rooms.removeNewRow', { number: row.number })" :title="t('rooms.removeNewRow', { number: row.number })" @click="dropRow(index)" />
              </li>
            </ol>
          </div>
          <div aria-live="polite" class="flex flex-col gap-1">
            <p v-if="isUpdate && !rows.length && !loadingExisting" class="text-small text-(--fg-muted)">{{ t('rooms.raiseToAdd') }}</p>
            <p v-if="takenNumbers.length" class="text-small text-(--danger)">{{ t('rooms.numbersOnFloor', { list: takenNumbers.join(', ') }) }}</p>
            <p v-if="invalidNumbers.length" class="text-small text-(--danger)">{{ t('rooms.invalidNumbers', { list: invalidNumbers.join(', ') }) }}</p>
            <p v-if="repeatedNumbers.length" class="text-small text-(--danger)">{{ t('rooms.repeatedNumbers', { list: repeatedNumbers.join(', ') }) }}</p>
            <p v-if="typesMissing" class="text-small text-(--fg-muted)">{{ t('rooms.typesMissing', { count: typesMissing }, typesMissing) }}</p>
          </div>
        </section>

        <UAlert v-if="refused.length" color="error" variant="soft" icon="i-lucide-triangle-alert" :title="t('rooms.numbersTaken', { list: refused.join(', ') }, refused.length)" role="alert" />
        <UAlert v-else-if="save.error.value" color="error" variant="soft" icon="i-lucide-triangle-alert" :title="errorMessage(save.error.value)" role="alert" />
        <div class="flex gap-2">
          <UButton type="submit" :loading="save.isPending.value" :disabled="!canSave">{{ submitLabel }}</UButton>
          <UButton color="neutral" variant="ghost" :disabled="save.isPending.value" @click="open = false">{{ t('common.cancel') }}</UButton>
        </div>
      </UForm>
      <FloorPricesSection v-if="seesPrices && form.floorId" :hotel="hotel" :room-type-ids="floorTypeIds" class="mt-6" />
      <RoomTypeDrawer v-if="canAddType" v-model:open="addingType" :room-type="null" @saved="typeAdded" />
    </template>
  </AppSlideover>
</template>
