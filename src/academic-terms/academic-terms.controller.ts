import { Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common'
import type { z } from 'zod'
import { JsonBody } from '../common/body.decorator'
import { Caller } from '../common/caller.decorator'
import { parsePage, queryString } from '../common/pagination'
import { P } from '../common/permissions'
import type { Principal } from '../common/principal'
import { fieldInvalid } from '../common/problem'
import { API, LoginOnly, Perm, Route, Tag } from '../common/route'
import {
  AcademicTerm,
  AcademicTermListQuery,
  AcademicTermPage,
  CreateAcademicTermRequest,
  UpdateAcademicTermRequest,
  type TermInput,
} from './academic-terms.schemas'
import { AcademicTermsService } from './academic-terms.service'
import { TERM_SORT } from './academic-terms.storage'

const read = Perm(P.academicTermRead)
const write = Perm(P.academicTermRead, P.academicTermWrite)
const DEFAULT_SORT = 'code,desc'

@Controller(`${API}/academic-terms`)
@Tag('AcademicTerms')
export class AcademicTermsController {
  constructor(private readonly svc: AcademicTermsService) {}

  @Get()
  @Route({
    id: 'listAcademicTerms',
    summary: 'Daftar periode akademik',
    access: read,
    query: AcademicTermListQuery,
    response: AcademicTermPage,
    sort: { default: DEFAULT_SORT, fields: TERM_SORT },
  })
  list(@Query() q: Record<string, unknown>) {
    const page = parsePage(q, TERM_SORT, DEFAULT_SORT)
    const raw = queryString(q.startYear)
    if (raw !== '' && !/^[+-]?\d+$/.test(raw))
      throw fieldInvalid('startYear', 'Tahun harus berupa angka.')
    return this.svc.list(page, raw === '' ? 0 : Number(raw), queryString(q.semester))
  }

  @Get('active')
  @Route({
    id: 'getActiveAcademicTerm',
    summary: 'Periode akademik yang sedang aktif',
    access: LoginOnly(),
    response: AcademicTerm,
  })
  active() {
    return this.svc.active()
  }

  @Post()
  @Route({
    id: 'createAcademicTerm',
    summary: 'Tambah periode akademik',
    access: write,
    body: CreateAcademicTermRequest,
    response: AcademicTerm,
    status: 201,
    errors: [409],
  })
  create(
    @Caller() actor: Principal,
    @JsonBody(CreateAcademicTermRequest) body: z.infer<typeof CreateAcademicTermRequest>,
  ) {
    return this.svc.create(actor, body)
  }

  @Get(':id')
  @Route({
    id: 'getAcademicTerm',
    summary: 'Detail periode akademik',
    access: read,
    response: AcademicTerm,
  })
  get(@Param('id') id: string) {
    return this.svc.get(id)
  }

  @Patch(':id')
  @Route({
    id: 'updateAcademicTerm',
    summary: 'Ubah periode akademik',
    access: write,
    body: UpdateAcademicTermRequest,
    response: AcademicTerm,
    errors: [409],
  })
  update(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(UpdateAcademicTermRequest) body: TermInput,
  ) {
    return this.svc.update(actor, id, body)
  }

  @Delete(':id')
  @Route({
    id: 'deleteAcademicTerm',
    summary: 'Hapus periode akademik (bukan yang aktif)',
    access: write,
    errors: [409],
  })
  async delete(@Caller() actor: Principal, @Param('id') id: string) {
    await this.svc.delete(actor, id)
  }

  @Post(':id/activate')
  @Route({
    id: 'activateAcademicTerm',
    summary: 'Jadikan periode aktif (periode aktif sebelumnya otomatis dinonaktifkan)',
    access: write,
    response: AcademicTerm,
    errors: [409],
  })
  activate(@Caller() actor: Principal, @Param('id') id: string) {
    return this.svc.activate(actor, id)
  }
}
