import { z } from 'zod'
import { defineApiHandler } from '../../../utils/apiHandler'
import { hotelRoomTypeUsage } from '../../../services/roomTypeService'
import { uuid } from '@hajj/contracts/schemas/common'

/** Rooms in inventory tonight at this hotel, per room type (§26: a hotel's Room types tab). */
export default defineApiHandler({
  auth: 'required',
  params: z.object({ hotelId: uuid }),
  handler: ({ ctx, params }) => hotelRoomTypeUsage(ctx, params.hotelId),
})
