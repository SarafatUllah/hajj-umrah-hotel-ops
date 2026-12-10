import { bedLayout } from '../utils/inventory'

/**
 * A bed count as said (§1.4): "4 beds", or with its layout when some are double beds: "2 beds (1 double, 1 single)".
 * A double bed sleeps two, a single one; the layout shows only when it says more than the count (`bedLayout`).
 */
export function useBeds() {
  const { t } = useI18n()
  return (beds: number, doubles = 0): string => {
    const total = t('capacity.beds', { count: beds }, beds)
    const layout = bedLayout(beds, doubles)
    if (!layout) return total
    const parts = [t('beds.doubles', { count: layout.doubles }, layout.doubles), ...(layout.singles > 0 ? [t('beds.singles', { count: layout.singles }, layout.singles)] : [])]
    return t('beds.withLayout', { beds: total, layout: parts.join(t('beds.separator')) })
  }
}
