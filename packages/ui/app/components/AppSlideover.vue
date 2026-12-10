<script setup lang="ts">
import { clampPanelWidth, MIN_PANEL_WIDTH, PANEL_WIDTH_STEP, panelWidthKey } from '../utils/panelWidth'

/**
 * A side panel (`USlideover`) whose width can be changed: drag its inner edge, or focus the edge and use the arrow
 * keys (Home/End: narrowest/widest); a double-click puts it back. The width is remembered on this device, per panel,
 * under `resizeKey`: a fixed name, never the title (a title naming a room or a quote would forget it for the next
 * one, and change with the language). Full height already, so only the width changes. Everything else is
 * `USlideover`'s: attributes and slots are passed on as they are.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps<{ resizeKey: string }>()
/** Declared here (not passed through) so a caller's `@update:open` knows it gets a boolean. */
const open = defineModel<boolean>('open', { default: false })
const attrs = useAttrs()
const slots = useSlots()
const { t } = useI18n()

const side = computed(() => (attrs.side as string | undefined) ?? 'right')
const resizable = computed(() => side.value === 'right' || side.value === 'left')
const key = computed(() => panelWidthKey(props.resizeKey))
const width = ref<number | null>(null)

/** The device's storage may be blocked (private mode) or full: the width is then simply not remembered. */
function stored(): string | null {
  try {
    return key.value ? localStorage.getItem(key.value) : null
  }
  catch {
    return null
  }
}
function store(value: number | null): void {
  try {
    if (!key.value) return
    if (value === null) localStorage.removeItem(key.value)
    else localStorage.setItem(key.value, String(Math.round(value)))
  }
  catch {
    // Not remembered on this device; the panel keeps the width for now.
  }
}
function readSaved(): void {
  const saved = Number(stored() ?? Number.NaN)
  width.value = Number.isFinite(saved) && saved > 0 ? clampPanelWidth(saved, window.innerWidth) : null
}
function remember(value: number | null): void {
  width.value = value
  // Put back to its own width: read it again once laid out, for the separator's value.
  if (value === null) remeasure()
  store(value)
}
function remeasure(): void {
  nextTick(() => requestAnimationFrame(measure))
}
watch(open, (isOpen) => {
  if (!isOpen || !import.meta.client) return
  readSaved()
  remeasure()
}, { immediate: true })
/** A narrower window narrows a chosen width too (and the separator's limits follow). */
function onWindowResize(): void {
  if (!open.value) return
  if (width.value !== null) width.value = clampPanelWidth(width.value, window.innerWidth)
  remeasure()
}
onMounted(() => window.addEventListener('resize', onWindowResize, { passive: true }))
onBeforeUnmount(() => window.removeEventListener('resize', onWindowResize))

const handle = ref<HTMLElement | null>(null)
const panel = () => handle.value?.closest<HTMLElement>('[data-slot="content"]') ?? null
/** The separator's range and value for assistive tech: the width now (chosen, else as laid out) between the limits. */
const measured = ref<number | null>(null)
const widest = ref(MIN_PANEL_WIDTH)
function measure(): void {
  if (!open.value) return
  widest.value = clampPanelWidth(Number.POSITIVE_INFINITY, window.innerWidth)
  measured.value = Math.round(panel()?.getBoundingClientRect().width ?? 0) || null
}
const valueNow = computed(() => width.value ?? measured.value ?? undefined)
/** The width a pointer at `x` asks for: from the panel's outer edge to the pointer. */
function widthAt(x: number): number {
  const rect = panel()?.getBoundingClientRect()
  if (!rect) return width.value ?? 0
  return side.value === 'right' ? rect.right - x : x - rect.left
}
const dragging = ref(false)
function startDrag(event: PointerEvent): void {
  if (event.button !== 0) return
  event.preventDefault()
  dragging.value = true
  handle.value?.setPointerCapture(event.pointerId)
}
function drag(event: PointerEvent): void {
  if (dragging.value) width.value = clampPanelWidth(widthAt(event.clientX), window.innerWidth)
}
function endDrag(event: PointerEvent): void {
  if (!dragging.value) return
  dragging.value = false
  handle.value?.releasePointerCapture(event.pointerId)
  remember(width.value)
}
/** Arrows move the edge itself: toward the page widens the panel. */
function onKey(event: KeyboardEvent): void {
  const current = width.value ?? panel()?.getBoundingClientRect().width ?? 0
  const widen = side.value === 'right' ? 'ArrowLeft' : 'ArrowRight'
  const narrow = side.value === 'right' ? 'ArrowRight' : 'ArrowLeft'
  const steps: Record<string, number> = { [widen]: current + PANEL_WIDTH_STEP, [narrow]: current - PANEL_WIDTH_STEP, Home: 0, End: Number.POSITIVE_INFINITY }
  const next = steps[event.key]
  if (next === undefined) return
  event.preventDefault()
  remember(clampPanelWidth(next, window.innerWidth))
}

/** The width as a style on the panel (over its `max-w-*`), only once one was chosen. */
const content = computed(() => {
  const given = (attrs.content ?? {}) as Record<string, unknown>
  if (!resizable.value || width.value === null) return given
  return { ...given, style: { width: `${width.value}px`, maxWidth: '100vw' } }
})
const passed = computed(() => {
  const { content: _content, ...rest } = attrs
  return rest
})
const otherSlots = computed(() => Object.keys(slots).filter(name => name !== 'body'))
</script>

<template>
  <USlideover v-bind="passed" v-model:open="open" :content="content">
    <template v-for="name in otherSlots" :key="name" #[name]="slotProps">
      <slot :name="name" v-bind="slotProps ?? {}" />
    </template>
    <template v-if="slots.body" #body="slotProps">
      <div
        v-if="resizable"
        ref="handle"
        role="separator"
        aria-orientation="vertical"
        tabindex="0"
        :aria-label="t('panel.resize')"
        :aria-valuemin="MIN_PANEL_WIDTH"
        :aria-valuemax="widest"
        :aria-valuenow="valueNow"
        :title="t('panel.resizeHint')"
        class="group absolute inset-y-0 z-10 hidden w-3 cursor-col-resize touch-none select-none focus:outline-none sm:block"
        :class="side === 'right' ? '-left-1.5' : '-right-1.5'"
        @pointerdown="startDrag"
        @pointermove="drag"
        @pointerup="endDrag"
        @pointercancel="endDrag"
        @dblclick="remember(null)"
        @keydown="onKey"
      >
        <span class="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 transition-colors group-hover:bg-(--primary) group-focus-visible:bg-(--primary)" :class="{ 'bg-(--primary)': dragging }" />
        <span class="absolute top-1/2 left-1/2 h-10 w-1.5 -translate-1/2 rounded-full bg-(--border) group-hover:bg-(--primary)" aria-hidden="true" />
      </div>
      <slot name="body" v-bind="slotProps ?? {}" />
    </template>
  </USlideover>
</template>
