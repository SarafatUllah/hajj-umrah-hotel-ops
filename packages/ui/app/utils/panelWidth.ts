/** A side panel is never narrower than this (px): its forms stop fitting. */
export const MIN_PANEL_WIDTH = 320
/** A side panel leaves at least this much of the page beside it (px), so it can still be clicked away. */
export const PANEL_PAGE_GAP = 48
/** One arrow-key press moves a panel's edge this far (px). */
export const PANEL_WIDTH_STEP = 32

/** A panel width kept between the narrowest and what the window leaves room for. */
export function clampPanelWidth(width: number, viewportWidth: number): number {
  const widest = Math.max(MIN_PANEL_WIDTH, viewportWidth - PANEL_PAGE_GAP)
  return Math.round(Math.min(Math.max(width, MIN_PANEL_WIDTH), widest))
}

/** Where a panel's chosen width is remembered on this device (`null`: a panel without a name is not remembered). */
export function panelWidthKey(name: string | undefined): string | null {
  const trimmed = name?.trim()
  return trimmed ? `panel-width:${trimmed}` : null
}
