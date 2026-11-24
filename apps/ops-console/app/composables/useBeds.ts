/**
 * A bed count as said (§1.4): "4 beds", or with its layout when some are double beds: "2 beds (1 double, 1 single)".
 * A double bed sleeps two, a single one; the layout shows only when it says more than the count.
 */
export function useBeds() {
  const { t } = useI18n()
  return (beds: number, doubles = 0): string => {
    const total = t('capacity.beds', { count: beds }, beds)
    if (doubles <= 0) return total
    const singles = beds - doubles
    const layout = [t('beds.doubles', { count: doubles }), ...(singles > 0 ? [t('beds.singles', { count: singles })] : [])].join(t('beds.separator'))
    return t('beds.withLayout', { beds: total, layout })
  }
}
