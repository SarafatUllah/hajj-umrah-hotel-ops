import { describe, expect, it } from 'vitest'
import { clampPanelWidth, MIN_PANEL_WIDTH, PANEL_PAGE_GAP, panelWidthKey } from '../app/utils/panelWidth'

describe('a side panel\'s width', () => {
  it('stays between the narrowest and what the window leaves room for', () => {
    expect(clampPanelWidth(640, 1440)).toBe(640)
    expect(clampPanelWidth(100, 1440)).toBe(MIN_PANEL_WIDTH)
    expect(clampPanelWidth(5000, 1440)).toBe(1440 - PANEL_PAGE_GAP)
    expect(clampPanelWidth(Number.POSITIVE_INFINITY, 1000)).toBe(1000 - PANEL_PAGE_GAP)
  })

  it('never goes under the narrowest, even in a small window', () => {
    expect(clampPanelWidth(900, 300)).toBe(MIN_PANEL_WIDTH)
  })

  it('is remembered per panel name, and not at all without one', () => {
    expect(panelWidthKey('Update rooms')).toBe('panel-width:Update rooms')
    expect(panelWidthKey('  ')).toBeNull()
    expect(panelWidthKey(undefined)).toBeNull()
  })
})
