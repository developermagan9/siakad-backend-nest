import { Controller, Get, Param, Patch, Post, Query } from '@nestjs/common'
import type { z } from 'zod'
import { JsonBody } from '../common/body.decorator'
import { Caller } from '../common/caller.decorator'
import { parsePage, queryString } from '../common/pagination'
import { P } from '../common/permissions'
import type { Principal } from '../common/principal'
import { AnyPerm, API, Perm, Route, Tag } from '../common/route'
import {
  CreateAccountRequest,
  CreateLecturerRequest,
  Lecturer,
  LecturerAccountResponse,
  LecturerListQuery,
  LecturerPage,
  UpdateLecturerRequest,
} from './academic.schemas'
import { LecturersService } from './lecturers.service'
import { LECTURER_SORT } from './lecturers.storage'

const read = Perm(P.lecturerRead)
const write = Perm(P.lecturerRead, P.lecturerWrite)

@Controller(`${API}/lecturers`)
@Tag('Academic')
export class LecturersController {
  constructor(private readonly svc: LecturersService) {}

  @Get()
  @Route({
    id: 'listLecturers',
    summary: 'Daftar dosen',
    access: AnyPerm(P.lecturerRead, P.studentRead),
    query: LecturerListQuery,
    response: LecturerPage,
    sort: { default: 'fullName,asc', fields: LECTURER_SORT },
  })
  list(@Query() q: Record<string, unknown>) {
    return this.svc.list(
      parsePage(q, LECTURER_SORT, 'fullName,asc'),
      queryString(q.studyProgramId),
      queryString(q.status),
    )
  }

  @Post()
  @Route({
    id: 'createLecturer',
    summary: 'Tambah dosen',
    access: write,
    body: CreateLecturerRequest,
    response: Lecturer,
    status: 201,
    errors: [409],
  })
  create(
    @Caller() actor: Principal,
    @JsonBody(CreateLecturerRequest) body: z.infer<typeof CreateLecturerRequest>,
  ) {
    return this.svc.create(actor, body)
  }

  @Get(':id')
  @Route({ id: 'getLecturer', summary: 'Detail dosen', access: read, response: Lecturer })
  get(@Param('id') id: string) {
    return this.svc.get(id)
  }

  @Patch(':id')
  @Route({
    id: 'updateLecturer',
    summary: 'Ubah dosen',
    access: write,
    body: UpdateLecturerRequest,
    response: Lecturer,
    errors: [409],
  })
  update(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(UpdateLecturerRequest) body: z.infer<typeof UpdateLecturerRequest>,
  ) {
    return this.svc.update(actor, id, body)
  }

  @Post(':id/account')
  @Route({
    id: 'createLecturerAccount',
    summary: 'Buat akun login dosen (peran Dosen)',
    access: write,
    body: CreateAccountRequest,
    response: LecturerAccountResponse,
    status: 201,
    errors: [409],
  })
  createAccount(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(CreateAccountRequest) body: z.infer<typeof CreateAccountRequest>,
  ) {
    return this.svc.createAccount(actor, id, body.username)
  }
}
