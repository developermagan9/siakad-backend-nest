import { Controller, Get, Param, Patch, Post, Query } from '@nestjs/common'
import type { z } from 'zod'
import { JsonBody } from '../common/body.decorator'
import { Caller } from '../common/caller.decorator'
import { parsePage, queryString } from '../common/pagination'
import { P } from '../common/permissions'
import type { Principal } from '../common/principal'
import { fieldInvalid } from '../common/problem'
import { API, Perm, Route, Tag } from '../common/route'
import {
  CreateStudentRequest,
  CreateStudentResponse,
  StudentActivation,
  StudentDetail,
  StudentListQuery,
  StudentPage,
  UpdateStudentRequest,
} from './academic.schemas'
import { StudentsService } from './students.service'
import { STUDENT_SORT } from './students.storage'

const read = Perm(P.studentRead)
const write = Perm(P.studentRead, P.studentWrite)

function entryYearOf(raw: string) {
  if (raw === '') return 0
  const n = Number(raw)
  if (!/^[+-]?\d+$/.test(raw) || n < 1950 || n > 2100)
    throw fieldInvalid('entryYear', 'Angkatan tidak valid.')
  return n
}

@Controller(`${API}/students`)
@Tag('Academic')
export class StudentsController {
  constructor(private readonly svc: StudentsService) {}

  @Get()
  @Route({
    id: 'listStudents',
    summary: 'Daftar mahasiswa',
    access: read,
    query: StudentListQuery,
    response: StudentPage,
    sort: { default: 'nim,asc', fields: STUDENT_SORT },
  })
  list(@Query() q: Record<string, unknown>) {
    const page = parsePage(q, STUDENT_SORT, 'nim,asc')
    return this.svc.list(page, {
      studyProgramId: queryString(q.studyProgramId),
      entryYear: entryYearOf(queryString(q.entryYear)),
      status: queryString(q.status),
      advisorId: queryString(q.advisorId),
    })
  }

  @Post()
  @Route({
    id: 'createStudent',
    summary: 'Tambah mahasiswa beserta akun login (username = NIM, peran Mahasiswa)',
    access: write,
    body: CreateStudentRequest,
    response: CreateStudentResponse,
    status: 201,
    errors: [409],
  })
  create(
    @Caller() actor: Principal,
    @JsonBody(CreateStudentRequest) body: z.infer<typeof CreateStudentRequest>,
  ) {
    return this.svc.create(actor, body)
  }

  @Get(':id')
  @Route({ id: 'getStudent', summary: 'Detail mahasiswa', access: read, response: StudentDetail })
  get(@Param('id') id: string) {
    return this.svc.get(id)
  }

  @Patch(':id')
  @Route({
    id: 'updateStudent',
    summary: 'Ubah data mahasiswa (NIM tidak dapat diubah)',
    access: write,
    body: UpdateStudentRequest,
    response: StudentDetail,
    errors: [409],
  })
  update(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(UpdateStudentRequest) body: z.infer<typeof UpdateStudentRequest>,
  ) {
    return this.svc.update(actor, id, body)
  }

  @Post(':id/activation')
  @Route({
    id: 'resendStudentActivation',
    summary: 'Kirim ulang aktivasi akun (tautan email atau kata sandi sementara baru)',
    access: write,
    response: StudentActivation,
  })
  resendActivation(@Caller() actor: Principal, @Param('id') id: string) {
    return this.svc.resendActivation(actor, id)
  }
}

@Controller(`${API}/me`)
@Tag('Me')
export class MyStudentController {
  constructor(private readonly svc: StudentsService) {}

  @Get('student')
  @Route({
    id: 'getMyStudent',
    summary: 'Biodata mahasiswa milik sendiri (swalayan)',
    access: Perm(P.studentReadOwn),
    response: StudentDetail,
    errors: [404],
  })
  mine(@Caller() p: Principal) {
    return this.svc.mine(p)
  }
}
