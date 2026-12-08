import { z } from 'zod'
import { defineApiHandler } from '../../../../../utils/apiHandler'
import { updateFloorRooms } from '../../../../../services/floorRoomsService'
import { updateFloorRoomsSchema } from '@hajj/contracts/schemas/room'
import { uuid } from '@hajj/contracts/schemas/common'

export default defineApiHandler({
  auth: 'required',
  params: z.object({ hotelId: uuid, floorId: uuid }),
  body: updateFloorRoomsSchema,
  handler: async ({ ctx, params, body }) => updateFloorRooms(ctx, params.hotelId, params.floorId, body),
})
