import { z } from 'zod'
import { v } from '../common/validation'
import { named, pageOf, pageQuery, t } from '../openapi/schemas'

export const TYPES = ['KELAS', 'LAB', 'AULA', 'SEMINAR'] as const
export const RoomType = named('RoomType', v.oneOf(TYPES))
export const RoomStatus = named('RoomStatus', v.oneOf(['ACTIVE', 'INACTIVE']))

const roomFields = {
  code: v.named('unitCode'),
  name: v.str(100),
  building: v.str(100),
  floor: v.optInt(-5, 100),
  capacity: v.int(1, 1000),
  type: RoomType,
}

export const CreateRoomRequest = named(
  'CreateRoomRequest',
  z.strictObject({ ...roomFields, notes: v.optStr(500) }),
)
export const UpdateRoomRequest = named(
  'UpdateRoomRequest',
  z.strictObject({ ...roomFields, status: RoomStatus, notes: v.optStr(500), version: v.version() }),
)

export const Room = named(
  'Room',
  z.object({
    id: t.id(),
    code: z.string(),
    name: z.string(),
    building: z.string(),
    floor: z.number().int().nullable(),
    capacity: z.number().int(),
    type: RoomType,
    status: RoomStatus,
    notes: z.string().nullable(),
    createdAt: t.timestamp(),
    updatedAt: t.timestamp(),
    version: t.int64(),
  }),
)
export const RoomPage = pageOf('RoomPage', Room)
export const RoomListQuery = pageQuery.extend({
  type: RoomType,
  status: RoomStatus,
  minCapacity: z.number().int().min(0).max(1000),
})

export type RoomDto = z.infer<typeof Room>
export type RoomInput = z.infer<typeof UpdateRoomRequest>
