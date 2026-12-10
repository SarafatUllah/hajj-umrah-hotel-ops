import { describe, expect, it } from 'vitest'
import { checkInLookupSchema } from '@hajj/contracts/schemas/booking'
import { receiptCheckInLink, receiptCodeFrom } from '@hajj/contracts/utils/receiptLink'

const CODE = 'Ab3_-xYz0123456789abcdefghijKLMN'

describe('receiptCheckInLink', () => {
  it('opens the hotel front desk with the code after #, never in the path or query', () => {
    const link = receiptCheckInLink('https://ops.example.com', 'MKK-AJYAD', CODE)
    expect(link).toBe(`https://ops.example.com/hotels/MKK-AJYAD/front-desk#code=${CODE}`)
    const url = new URL(link!)
    expect(url.pathname + url.search).not.toContain(CODE)
  })

  it('keeps only the origin of the configured address', () => {
    expect(receiptCheckInLink(' http://ops.localhost:6003/some/path/?x=1 ', 'MED-CENT', CODE))
      .toBe(`http://ops.localhost:6003/hotels/MED-CENT/front-desk#code=${CODE}`)
  })

  it('encodes the hotel code as one path segment', () => {
    expect(receiptCheckInLink('https://ops.example.com', 'A/B ?', CODE))
      .toBe(`https://ops.example.com/hotels/A%2FB%20%3F/front-desk#code=${CODE}`)
  })

  it.each(['', 'not a url', 'javascript:alert(1)', 'ftp://ops.example.com', 'data:text/html,x'])(
    'gives no link (the bare code is shown instead) for the address %j',
    (address) => {
      expect(receiptCheckInLink(address, 'MKK-AJYAD', CODE)).toBeNull()
    },
  )

  it('gives no link for something that is not a check-in code', () => {
    expect(receiptCheckInLink('https://ops.example.com', 'MKK-AJYAD', 'short')).toBeNull()
    expect(receiptCheckInLink('https://ops.example.com', 'MKK-AJYAD', `${CODE}#x`)).toBeNull()
  })
})

describe('receiptCodeFrom', () => {
  it('reads the bare code of receipts printed before the link (spaces trimmed)', () => {
    expect(receiptCodeFrom(`  ${CODE}\n`)).toBe(CODE)
  })

  it('reads the code from a whole receipt link', () => {
    expect(receiptCodeFrom(`https://ops.example.com/hotels/MKK-AJYAD/front-desk#code=${CODE}`)).toBe(CODE)
  })

  it('reads the code from the fragment alone, as the page sees it', () => {
    expect(receiptCodeFrom(`#code=${CODE}`)).toBe(CODE)
    expect(receiptCodeFrom(`#other=1&code=${CODE}`)).toBe(CODE)
  })

  it.each([
    '',
    'hello',
    'https://ops.example.com/hotels/MKK-AJYAD/front-desk',
    `https://ops.example.com/front-desk?code=${CODE}`,
    '#code=short',
    `#code=${CODE}x`,
    '#',
  ])('finds no code in %j', (scanned) => {
    expect(receiptCodeFrom(scanned)).toBeNull()
  })

  it('agrees with what the check-in lookup accepts', () => {
    const code = receiptCodeFrom(receiptCheckInLink('https://ops.example.com', 'MKK-AJYAD', CODE)!)
    expect(checkInLookupSchema.safeParse({ receiptToken: code }).success).toBe(true)
  })
})
