import { setResponseStatus } from 'h3'
import { z } from 'zod'
import { rateSchema } from '@hajj/contracts/schemas/bookingRules'
import { uuid } from '@hajj/contracts/schemas/common'
import { setRateForDates } from '../../../services/booking'
import { defineApiHandler } from '../../../utils/apiHandler'

/**
 * A room type's price for some nights: its rates on those nights are split around them (`setRateForDates`). Not
 * under `booking-rules/rates/`: a folder there would shadow `booking-rules/[kind]` for rates.
 */
export default defineApiHandler({
  params: z.object({ hotelId: uuid }),
  body: rateSchema,
  auth: 'required',
  handler: async ({ event, ctx, params, body }) => {
    const created = await setRateForDates(ctx, params.hotelId, body)
    setResponseStatus(event, 201)
    return created
  },
})
