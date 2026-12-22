import { Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common'
import { z } from 'zod'
import { JsonBody } from '../common/body.decorator'
import { Caller } from '../common/caller.decorator'
import { queryString } from '../common/pagination'
import { P } from '../common/permissions'
import type { Principal } from '../common/principal'
import { AnyPerm, API, Perm, Route, Tag } from '../common/route'
import {
  CreateFacultyRequest,
  CreateStudyProgramRequest,
  Faculty,
  StudyProgram,
  StudyProgramListQuery,
  UpdateFacultyRequest,
  UpdateStudyProgramRequest,
} from './academic.schemas'
import { FacultiesService } from './faculties.service'

const read = Perm(P.facultyRead)
const write = Perm(P.facultyRead, P.facultyWrite)

@Controller(`${API}/faculties`)
@Tag('Academic')
export class FacultiesController {
  constructor(private readonly svc: FacultiesService) {}

  @Get()
  @Route({
    id: 'listFaculties',
    summary: 'Daftar fakultas beserta program studinya',
    access: read,
    response: z.array(Faculty),
  })
  list() {
    return this.svc.faculties()
  }

  @Post()
  @Route({
    id: 'createFaculty',
    summary: 'Tambah fakultas',
    access: write,
    body: CreateFacultyRequest,
    response: Faculty,
    status: 201,
    errors: [409],
  })
  create(
    @Caller() actor: Principal,
    @JsonBody(CreateFacultyRequest) body: z.infer<typeof CreateFacultyRequest>,
  ) {
    return this.svc.createFaculty(actor, body)
  }

  @Patch(':id')
  @Route({
    id: 'updateFaculty',
    summary: 'Ubah fakultas',
    access: write,
    body: UpdateFacultyRequest,
    response: Faculty,
    errors: [409],
  })
  update(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(UpdateFacultyRequest) body: z.infer<typeof UpdateFacultyRequest>,
  ) {
    return this.svc.updateFaculty(actor, id, body)
  }

  @Delete(':id')
  @Route({
    id: 'deleteFaculty',
    summary: 'Hapus fakultas tanpa program studi',
    access: write,
    errors: [409],
  })
  async delete(@Caller() actor: Principal, @Param('id') id: string) {
    await this.svc.deleteFaculty(actor, id)
  }
}

@Controller(`${API}/study-programs`)
@Tag('Academic')
export class StudyProgramsController {
  constructor(private readonly svc: FacultiesService) {}

  @Get()
  @Route({
    id: 'listStudyPrograms',
    summary: 'Daftar program studi',
    access: AnyPerm(P.facultyRead, P.studentRead, P.lecturerRead),
    query: StudyProgramListQuery,
    response: z.array(StudyProgram),
  })
  list(@Query() q: Record<string, unknown>) {
    return this.svc.studyPrograms(queryString(q.facultyId))
  }

  @Post()
  @Route({
    id: 'createStudyProgram',
    summary: 'Tambah program studi',
    access: write,
    body: CreateStudyProgramRequest,
    response: StudyProgram,
    status: 201,
    errors: [409],
  })
  create(
    @Caller() actor: Principal,
    @JsonBody(CreateStudyProgramRequest) body: z.infer<typeof CreateStudyProgramRequest>,
  ) {
    return this.svc.createStudyProgram(actor, body)
  }

  @Patch(':id')
  @Route({
    id: 'updateStudyProgram',
    summary: 'Ubah program studi',
    access: write,
    body: UpdateStudyProgramRequest,
    response: StudyProgram,
    errors: [409],
  })
  update(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(UpdateStudyProgramRequest) body: z.infer<typeof UpdateStudyProgramRequest>,
  ) {
    return this.svc.updateStudyProgram(actor, id, body)
  }

  @Delete(':id')
  @Route({
    id: 'deleteStudyProgram',
    summary: 'Hapus program studi yang tidak dipakai',
    access: write,
    errors: [409],
  })
  async delete(@Caller() actor: Principal, @Param('id') id: string) {
    await this.svc.deleteStudyProgram(actor, id)
  }
}
