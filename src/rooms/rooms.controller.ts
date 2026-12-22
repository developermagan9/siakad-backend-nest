import { Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common'
import type { z } from 'zod'
import { JsonBody } from '../common/body.decorator'
import { Caller } from '../common/caller.decorator'
import { parsePage, queryString } from '../common/pagination'
import { P } from '../common/permissions'
import type { Principal } from '../common/principal'
import { fieldInvalid } from '../common/problem'
import { API, Perm, Route, Tag } from '../common/route'
import {
  CreateRoomRequest,
  Room,
  RoomListQuery,
  RoomPage,
  UpdateRoomRequest,
  type RoomInput,
} from './rooms.schemas'
import { RoomsService } from './rooms.service'
import { ROOM_SORT } from './rooms.storage'

const read = Perm(P.roomRead)
const write = Perm(P.roomRead, P.roomWrite)

@Controller(`${API}/rooms`)
@Tag('Rooms')
export class RoomsController {
  constructor(private readonly svc: RoomsService) {}

  @Get()
  @Route({
    id: 'listRooms',
    summary: 'Daftar ruang kuliah',
    access: read,
    query: RoomListQuery,
    response: RoomPage,
    sort: { default: 'code,asc', fields: ROOM_SORT },
  })
  list(@Query() q: Record<string, unknown>) {
    const page = parsePage(q, ROOM_SORT, 'code,asc')
    const raw = queryString(q.minCapacity)
    const minCapacity = raw === '' ? 0 : Number(raw)
    if (raw !== '' && !/^[+-]?\d+$/.test(raw)) {
      throw fieldInvalid('minCapacity', 'Kapasitas minimal harus berupa angka.')
    }
    return this.svc.list(page, queryString(q.type), queryString(q.status), minCapacity)
  }

  @Post()
  @Route({
    id: 'createRoom',
    summary: 'Tambah ruang kuliah',
    access: write,
    body: CreateRoomRequest,
    response: Room,
    status: 201,
    errors: [409],
  })
  create(
    @Caller() actor: Principal,
    @JsonBody(CreateRoomRequest) body: z.infer<typeof CreateRoomRequest>,
  ) {
    return this.svc.create(actor, body)
  }

  @Get(':id')
  @Route({ id: 'getRoom', summary: 'Detail ruang kuliah', access: read, response: Room })
  get(@Param('id') id: string) {
    return this.svc.get(id)
  }

  @Patch(':id')
  @Route({
    id: 'updateRoom',
    summary: 'Ubah ruang kuliah',
    access: write,
    body: UpdateRoomRequest,
    response: Room,
    errors: [409],
  })
  update(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(UpdateRoomRequest) body: RoomInput,
  ) {
    return this.svc.update(actor, id, body)
  }

  @Delete(':id')
  @Route({ id: 'deleteRoom', summary: 'Hapus ruang kuliah', access: write })
  async delete(@Caller() actor: Principal, @Param('id') id: string) {
    await this.svc.delete(actor, id)
  }
}
