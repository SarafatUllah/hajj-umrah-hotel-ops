import { z } from 'zod'
import { clearableText, optionalText, requiredText } from './common'

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,19}$/

/**
 * `defaultSellableCapacity` deliberately has no relation enforced against `defaultPhysicalBeds` —
 * sellable may be lower than, equal to, or GREATER than physical beds (extra sellable capacity beyond
 * physical beds is a real scenario in this domain), so no cross-field rule ties them. `defaultDoubleBeds` counts among
 * the beds (a double sleeps two): at most `defaultPhysicalBeds` — checked here when both are sent, and by the service
 * (against the stored type) on an update that sends one.
 */
const roomTypeFields = z.object({
  code: z.string().regex(CODE_PATTERN, { message: 'Code must be 2-20 characters: uppercase letters, digits, underscores and hyphens, starting with a letter or digit' }),
  name: requiredText(120),
  description: optionalText(500),
  defaultPhysicalBeds: z.number().int().min(1).max(30).default(4),
  defaultDoubleBeds: z.number().int().min(0).max(30).default(0),
  defaultSellableCapacity: z.number().int().min(0).max(30).default(4),
  sortOrder: z.number().int().min(0).max(1000).default(0),
}).strict()

const DOUBLE_BEDS_MESSAGE = 'Double beds are counted among the beds: at most as many as the beds'

export const createRoomTypeSchema = roomTypeFields.refine(body => body.defaultDoubleBeds <= body.defaultPhysicalBeds, { message: DOUBLE_BEDS_MESSAGE, path: ['defaultDoubleBeds'] })

export type CreateRoomTypeInput = z.infer<typeof createRoomTypeSchema>

/** `.partial().strict()` — `id`/`organizationId`/`isActive` were never fields of the base schema, so any attempt to set them is a 422. */
export const updateRoomTypeSchema = roomTypeFields.partial().extend({ description: clearableText(500) }).strict()
  .refine(body => body.defaultDoubleBeds === undefined || body.defaultPhysicalBeds === undefined || body.defaultDoubleBeds <= body.defaultPhysicalBeds, { message: DOUBLE_BEDS_MESSAGE, path: ['defaultDoubleBeds'] })

export type UpdateRoomTypeInput = z.infer<typeof updateRoomTypeSchema>

/** Query-string flag: only the literal strings `'true'`/`'false'` are accepted — never a loosely-truthy coercion. */
const includeInactiveFlag = z.enum(['true', 'false']).optional().transform(v => v === 'true')

export const listRoomTypesQuerySchema = z.object({
  includeInactive: includeInactiveFlag,
}).strict()

export type ListRoomTypesQuery = z.infer<typeof listRoomTypesQuerySchema>
