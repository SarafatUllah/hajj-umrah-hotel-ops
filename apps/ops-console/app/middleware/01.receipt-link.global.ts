import { receiptCodeFrom } from '@hajj/contracts/utils/receiptLink'
import { isFrontDeskPath } from '../utils/frontDeskLink'

/**
 * A receipt's QR link (`/hotels/<code>/front-desk#code=…`, `@hajj/contracts/utils/receiptLink`): before any other
 * check runs, the check-in code is taken out of the address (the history entry is replaced) and kept in memory for
 * that front desk page. So it is never copied into the sign-in page's `redirect` (a page rendered on the server).
 * Runs first (`01.`): the sign-in and two-factor redirects only ever see the address without it.
 */
export default defineNuxtRouteMiddleware((to) => {
  if (!to.hash || !isFrontDeskPath(to.path)) return
  const code = receiptCodeFrom(to.hash)
  if (code === null) return
  useLinkedReceiptCode().value = { code, path: to.path, at: Date.now() }
  return navigateTo({ path: to.path, query: to.query }, { replace: true })
})
