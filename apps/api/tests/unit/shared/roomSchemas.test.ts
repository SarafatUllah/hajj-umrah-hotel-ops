import { describe, expect, it } from 'vitest'
import { bulkCreateRoomsSchema, createRoomSchema, updateFloorRoomsSchema, updateRoomSchema } from '@hajj/contracts/schemas/room'

const ROOM = { floorId: '00000000-0000-4000-8000-000000000001', roomTypeId: '00000000-0000-4000-8000-000000000002', roomNumber: '401', inServiceFrom: '2026-10-21' }

describe('room notes', () => {
  it('empty notes are none: left out on create, cleared on update', () => {
    expect(createRoomSchema.parse({ ...ROOM, notes: '  ' }).notes).toBeUndefined()
    expect(updateRoomSchema.parse({ notes: '' })).toEqual({ notes: null })
    expect(updateRoomSchema.parse({ notes: null })).toEqual({ notes: null })
  })

  it('a room is created with its type\'s capacity unless both numbers are given; capacity never changes on update', () => {
    expect(createRoomSchema.parse(ROOM)).toMatchObject({ features: [] })
    expect(createRoomSchema.safeParse({ ...ROOM, physicalBeds: 0 }).success).toBe(false)
    expect(updateRoomSchema.safeParse({ physicalBeds: 5 }).success).toBe(false)
  })
})

describe('bulkCreateRoomsSchema — one type for all, or each room its own', () => {
  const FLOOR = '00000000-0000-4000-8000-000000000001'
  const DOUBLE = '00000000-0000-4000-8000-000000000002'
  const TRIPLE = '00000000-0000-4000-8000-000000000003'
  const base = { floorId: FLOOR, inServiceFrom: '2026-10-21' }

  it('accepts each room with its own type', () => {
    expect(bulkCreateRoomsSchema.safeParse({ ...base, rooms: [{ number: '401', roomTypeId: DOUBLE }, { number: '402', roomTypeId: TRIPLE }] }).success).toBe(true)
  })

  it('still accepts one type for a range or a list', () => {
    expect(bulkCreateRoomsSchema.safeParse({ ...base, roomTypeId: DOUBLE, range: { from: 1, to: 3 } }).success).toBe(true)
    expect(bulkCreateRoomsSchema.safeParse({ ...base, roomTypeId: DOUBLE, numbers: ['401'] }).success).toBe(true)
  })

  it('needs exactly one of numbers, range or rooms', () => {
    expect(bulkCreateRoomsSchema.safeParse({ ...base, roomTypeId: DOUBLE }).success).toBe(false)
    expect(bulkCreateRoomsSchema.safeParse({ ...base, roomTypeId: DOUBLE, numbers: ['401'], rooms: [{ number: '402', roomTypeId: DOUBLE }] }).success).toBe(false)
  })

  it('needs a type with numbers or a range', () => {
    expect(bulkCreateRoomsSchema.safeParse({ ...base, numbers: ['401'] }).success).toBe(false)
  })

  it('refuses a shared type or shared beds beside rooms that each have their own', () => {
    const rooms = [{ number: '401', roomTypeId: DOUBLE }]
    expect(bulkCreateRoomsSchema.safeParse({ ...base, rooms, roomTypeId: DOUBLE }).success).toBe(false)
    expect(bulkCreateRoomsSchema.safeParse({ ...base, rooms, physicalBeds: 2 }).success).toBe(false)
  })

  it('refuses a room without a type, and an empty list', () => {
    expect(bulkCreateRoomsSchema.safeParse({ ...base, rooms: [{ number: '401' }] }).success).toBe(false)
    expect(bulkCreateRoomsSchema.safeParse({ ...base, rooms: [] }).success).toBe(false)
  })
})

describe('updateFloorRoomsSchema — add new rooms, retype existing ones', () => {
  const ROOM = '00000000-0000-4000-8000-000000000004'
  const TYPE = '00000000-0000-4000-8000-000000000002'

  it('accepts a retype alone, or new rooms with their first night', () => {
    expect(updateFloorRoomsSchema.safeParse({ retype: [{ roomId: ROOM, roomTypeId: TYPE }] }).success).toBe(true)
    expect(updateFloorRoomsSchema.safeParse({ inServiceFrom: '2026-10-21', add: [{ number: '122', roomTypeId: TYPE }] }).success).toBe(true)
  })

  it('refuses nothing to do, new rooms without a first night, and one room retyped twice', () => {
    expect(updateFloorRoomsSchema.safeParse({}).success).toBe(false)
    expect(updateFloorRoomsSchema.safeParse({ add: [{ number: '122', roomTypeId: TYPE }] }).success).toBe(false)
    expect(updateFloorRoomsSchema.safeParse({ retype: [{ roomId: ROOM, roomTypeId: TYPE }, { roomId: ROOM, roomTypeId: TYPE }] }).success).toBe(false)
  })

  it('accepts a removal alone, and refuses a room both retyped and removed', () => {
    expect(updateFloorRoomsSchema.safeParse({ remove: [ROOM] }).success).toBe(true)
    expect(updateFloorRoomsSchema.safeParse({ remove: [ROOM], retype: [{ roomId: ROOM, roomTypeId: TYPE }] }).success).toBe(false)
  })
})
