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
  Course,
  CourseListQuery,
  CoursePage,
  CreateCourseRequest,
  UpdateCourseRequest,
  type CourseInput,
} from './courses.schemas'
import { CoursesService } from './courses.service'
import { COURSE_SORT } from './courses.storage'

const read = Perm(P.courseRead)
const write = Perm(P.courseRead, P.courseWrite)

function semesterOf(raw: string) {
  if (raw === '') return 0
  const n = Number(raw)
  if (!/^[+-]?\d+$/.test(raw) || n < 1 || n > 14)
    throw fieldInvalid('semester', 'Semester harus 1–14.')
  return n
}

@Controller(`${API}/courses`)
@Tag('Courses')
export class CoursesController {
  constructor(private readonly svc: CoursesService) {}

  @Get()
  @Route({
    id: 'listCourses',
    summary: 'Daftar mata kuliah',
    access: read,
    query: CourseListQuery,
    response: CoursePage,
    sort: { default: 'code,asc', fields: COURSE_SORT },
  })
  list(@Query() q: Record<string, unknown>) {
    return this.svc.list(parsePage(q, COURSE_SORT, 'code,asc'), {
      studyProgramId: queryString(q.studyProgramId),
      type: queryString(q.type),
      status: queryString(q.status),
      semester: semesterOf(queryString(q.semester)),
    })
  }

  @Post()
  @Route({
    id: 'createCourse',
    summary: 'Tambah mata kuliah',
    access: write,
    body: CreateCourseRequest,
    response: Course,
    status: 201,
    errors: [409],
  })
  create(
    @Caller() actor: Principal,
    @JsonBody(CreateCourseRequest) body: z.infer<typeof CreateCourseRequest>,
  ) {
    return this.svc.create(actor, body)
  }

  @Get(':id')
  @Route({ id: 'getCourse', summary: 'Detail mata kuliah', access: read, response: Course })
  get(@Param('id') id: string) {
    return this.svc.get(id)
  }

  @Patch(':id')
  @Route({
    id: 'updateCourse',
    summary: 'Ubah mata kuliah beserta prasyaratnya',
    access: write,
    body: UpdateCourseRequest,
    response: Course,
    errors: [409],
  })
  update(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(UpdateCourseRequest) body: CourseInput,
  ) {
    return this.svc.update(actor, id, body)
  }

  @Delete(':id')
  @Route({
    id: 'deleteCourse',
    summary: 'Hapus mata kuliah yang tidak menjadi prasyarat',
    access: write,
    errors: [409],
  })
  async delete(@Caller() actor: Principal, @Param('id') id: string) {
    await this.svc.delete(actor, id)
  }
}
