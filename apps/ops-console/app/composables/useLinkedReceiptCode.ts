import type { LinkedReceiptCode } from '../utils/frontDeskLink'

/**
 * The check-in code of a receipt's QR link (`middleware/01.receipt-link.global.ts`), held in memory only — never in
 * the address, the browser's storage or a request — until its front desk page uses or drops it
 * (`usableLinkedCode`: that page only, within a few minutes).
 */
export function useLinkedReceiptCode() {
  return useState<LinkedReceiptCode | null>('ops-linked-receipt-code', () => null)
}
