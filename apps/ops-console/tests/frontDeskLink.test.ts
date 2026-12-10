import { describe, expect, it } from 'vitest'
import { isFrontDeskPath, LINKED_CODE_TTL_MS, usableLinkedCode } from '../app/utils/frontDeskLink'

const CODE = 'Ab3_-xYz0123456789abcdefghijKLMN'
const DESK = '/hotels/MKK-AJYAD/front-desk'
const ARRIVED = 1_000_000

describe('isFrontDeskPath', () => {
  it.each([DESK, '/hotels/MED-CENT/front-desk/', '/hotels/A%2FB/front-desk'])('a receipt link opens %s', (path) => {
    expect(isFrontDeskPath(path)).toBe(true)
  })

  it.each(['/login', '/', '/hotels/MKK-AJYAD', '/hotels/MKK-AJYAD/rooms', '/hotels/x/y/front-desk', '/front-desk', '/hotels//front-desk'])(
    'a receipt link does nothing on %s',
    (path) => {
      expect(isFrontDeskPath(path)).toBe(false)
    },
  )
})

describe('usableLinkedCode', () => {
  const linked = { code: CODE, path: DESK, at: ARRIVED }

  it('gives the code to its own front desk while fresh (sign-in included)', () => {
    expect(usableLinkedCode(linked, DESK, ARRIVED)).toBe(CODE)
    expect(usableLinkedCode(linked, DESK, ARRIVED + LINKED_CODE_TTL_MS)).toBe(CODE)
  })

  it('drops a code left over from an abandoned link', () => {
    expect(usableLinkedCode(linked, DESK, ARRIVED + LINKED_CODE_TTL_MS + 1)).toBeNull()
  })

  it('never gives one hotel\'s code to another hotel\'s front desk', () => {
    expect(usableLinkedCode(linked, '/hotels/MED-CENT/front-desk', ARRIVED)).toBeNull()
  })

  it('gives nothing when no link brought a code, or the clock went back', () => {
    expect(usableLinkedCode(null, DESK, ARRIVED)).toBeNull()
    expect(usableLinkedCode(linked, DESK, ARRIVED - 1)).toBeNull()
  })
})
