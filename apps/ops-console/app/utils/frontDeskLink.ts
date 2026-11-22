/**
 * A receipt's QR link to a front desk (`@hajj/contracts/utils/receiptLink`): which addresses it applies to, and when
 * the code it brought may still open a booking.
 */

/** A receipt code that arrived in a QR link: the front desk page it is for, and when it arrived (ms). */
export interface LinkedReceiptCode {
  code: string
  path: string
  at: number
}

/** Long enough to sign in (with a two-factor code), short enough that an abandoned link never fires later. */
export const LINKED_CODE_TTL_MS = 5 * 60 * 1000

const FRONT_DESK_PATH = /^\/hotels\/[^/]+\/front-desk\/?$/

/** A hotel's front desk page (`/hotels/<code>/front-desk`): the only page a receipt link opens. */
export function isFrontDeskPath(path: string): boolean {
  return FRONT_DESK_PATH.test(path)
}

/** The linked code this front desk page may use now: its own, and still fresh; otherwise none. */
export function usableLinkedCode(linked: LinkedReceiptCode | null, path: string, now: number): string | null {
  if (linked === null || linked.path !== path) return null
  const age = now - linked.at
  return age >= 0 && age <= LINKED_CODE_TTL_MS ? linked.code : null
}
