import { z } from 'zod'
import { roomCapacityForDatesSchema } from '@hajj/contracts/schemas/capacityPeriod'
import { uuid } from '@hajj/contracts/schemas/common'
import { setRoomCapacityForDates } from '../../../../../services/roomDatedCapacityService'
import { defineApiHandler } from '../../../../../utils/apiHandler'

/** One room's capacity for some nights only (`setRoomCapacityForDates`). */
export default defineApiHandler({
  auth: 'required',
  params: z.object({ hotelId: uuid, roomId: uuid }),
  body: roomCapacityForDatesSchema,
  handler: ({ ctx, params, body }) => setRoomCapacityForDates(ctx, params.hotelId, params.roomId, body),
})
