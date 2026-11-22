/**
 * The receipt's QR code (v7 §17, §21). It opens the ops console's front desk of the booking's hotel with the check-in
 * code filled in, so a phone camera or the desk's scanner goes straight to the booking. The code travels after `#`:
 * browsers never send that part to a server, so it stays out of request lines, logs and `Referer`. Staff must still be
 * signed in, with check-in rights at that hotel, for the code to open anything.
 *
 * Receipts printed before the link carried the bare code: reading accepts both.
 */

/** A check-in code: 24 random bytes, base64url (what `POST /api/check-in/lookup` takes). */
export const RECEIPT_CODE_PATTERN = /^[\w-]{32}$/

/** The fragment key that carries the code (`#code=…`). */
const CODE_KEY = 'code'

/**
 * The link the QR holds: `<ops console>/hotels/<hotel code>/front-desk#code=<code>`. `null` when the ops console's
 * address is not configured (the QR then holds the bare code, as before) or is not an http(s) origin.
 */
export function receiptCheckInLink(opsConsoleUrl: string, hotelCode: string, receiptCode: string): string | null {
  const origin = originOf(opsConsoleUrl)
  if (origin === null || !RECEIPT_CODE_PATTERN.test(receiptCode)) return null
  return `${origin}/hotels/${encodeURIComponent(hotelCode)}/front-desk#${CODE_KEY}=${receiptCode}`
}

/**
 * The check-in code in what was scanned, typed or opened: the bare code, a receipt link, or just its `#code=…` part.
 * `null` when there is none.
 */
export function receiptCodeFrom(scanned: string): string | null {
  const text = scanned.trim()
  if (RECEIPT_CODE_PATTERN.test(text)) return text
  const hashAt = text.indexOf('#')
  if (hashAt === -1) return null
  const code = new URLSearchParams(text.slice(hashAt + 1)).get(CODE_KEY)
  return code !== null && RECEIPT_CODE_PATTERN.test(code) ? code : null
}

function originOf(url: string): string | null {
  try {
    const parsed = new URL(url.trim())
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null
  }
  catch {
    return null
  }
}
