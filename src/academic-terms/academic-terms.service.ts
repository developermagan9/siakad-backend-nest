import { Inject, Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AuditService } from '../audit/audit.service'
import { CLOCK, type Clock } from '../common/clock'
import { isId, newId } from '../common/ids'
import { newPage, type PageParams } from '../common/pagination'
import type { Principal } from '../common/principal'
import { conflict, fieldInvalid, notFound, versionConflict } from '../common/problem'
import { CONFIG, type AppConfig } from '../config/config'
import type {
  AcademicTermDto,
  CreateAcademicTermRequest,
  TermInput,
} from './academic-terms.schemas'
import {
  AcademicTermsStorage,
  ActiveTaken,
  PeriodTaken,
  TermVersionConflict,
  type TermRecord,
} from './academic-terms.storage'
import { emptyToNull, krsStatus, localDate, termName, validateDates } from './rules'

const termNotFound = () => notFound('ACADEMIC_TERM_NOT_FOUND', 'Periode akademik tidak ditemukan.')

function mapErr(rec?: TermRecord) {
  return (err: unknown): never => {
    if (err instanceof PeriodTaken && rec) {
      const msg = `Periode ${termName(rec.semester, rec.startYear)} sudah ada.`
      throw conflict('ACADEMIC_TERM_EXISTS', msg).withField('semester', msg)
    }
    if (err instanceof ActiveTaken) {
      throw conflict(
        'ACADEMIC_TERM_ACTIVE_CHANGED',
        'Periode aktif baru saja diganti pengguna lain. Muat ulang halaman lalu coba lagi.',
      )
    }
    if (err instanceof TermVersionConflict) throw versionConflict()
    throw err
  }
}

const snapshot = (r: TermRecord) => ({
  startYear: r.startYear,
  semester: r.semester,
  startDate: r.startDate,
  endDate: r.endDate,
  krsStartDate: r.krsStartDate,
  krsEndDate: r.krsEndDate,
})

const termSnapshot = (t: AcademicTermDto) => ({
  code: t.code,
  startYear: t.startYear,
  semester: t.semester,
  startDate: t.startDate,
  endDate: t.endDate,
  krsStartDate: t.krsStartDate,
  krsEndDate: t.krsEndDate,
  isActive: t.isActive,
})

@Injectable()
export class AcademicTermsService {
  constructor(
    private readonly storage: AcademicTermsStorage,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  async list(p: PageParams, startYear: number, semester: string) {
    if (!['', 'GANJIL', 'GENAP', 'PENDEK'].includes(semester)) {
      throw fieldInvalid('semester', 'Semester harus GANJIL, GENAP, atau PENDEK.')
    }
    if (startYear !== 0 && (startYear < 2000 || startYear > 2100)) {
      throw fieldInvalid('startYear', 'Tahun harus 2000–2100.')
    }
    const { items, total } = await this.storage.list(p, startYear, semester)
    const today = this.today()
    return newPage(
      items.map((t) => this.fill(t, today)),
      p,
      total,
    )
  }

  async get(id: string) {
    if (!isId(id)) throw termNotFound()
    const t = await this.storage.get(id)
    if (!t) throw termNotFound()
    return this.fill(t, this.today())
  }

  async active() {
    const t = await this.storage.getActive()
    if (!t)
      throw notFound('ACTIVE_ACADEMIC_TERM_NOT_FOUND', 'Belum ada periode akademik yang aktif.')
    return this.fill(t, this.today())
  }

  async create(actor: Principal, req: z.infer<typeof CreateAcademicTermRequest>) {
    const rec = this.toRecord(newId(), { ...req, version: 0 }, actor)
    validateDates(rec.startDate, rec.endDate, rec.krsStartDate, rec.krsEndDate)
    await this.storage.db.withTx(async () => {
      await this.storage.insert(rec).catch(mapErr(rec))
      await this.record(actor, 'ACADEMIC_TERM_CREATED', rec.id, undefined, snapshot(rec))
    })
    return this.get(rec.id)
  }

  async update(actor: Principal, id: string, req: TermInput) {
    const rec = this.toRecord(id, req, actor)
    validateDates(rec.startDate, rec.endDate, rec.krsStartDate, rec.krsEndDate)
    await this.storage.db.withTx(async () => {
      const before = await this.lock(id)
      if (before.version !== rec.version) throw versionConflict()
      await this.storage.update(rec).catch(mapErr(rec))
      await this.record(actor, 'ACADEMIC_TERM_UPDATED', id, termSnapshot(before), snapshot(rec))
    })
    return this.get(id)
  }

  async activate(actor: Principal, id: string) {
    await this.storage.db.withTx(async () => {
      const current = await this.storage.getActive(true)
      const target = await this.lock(id)
      if (target.isActive) return
      if (current) await this.storage.setActive(current.id, false, actor.userId).catch(mapErr())
      await this.storage.setActive(id, true, actor.userId).catch(mapErr())
      await this.record(
        actor,
        'ACADEMIC_TERM_ACTIVATED',
        id,
        { activeTermId: current?.id ?? null },
        { activeTermId: id, code: target.code },
      )
    })
    return this.get(id)
  }

  async delete(actor: Principal, id: string) {
    await this.storage.db.withTx(async () => {
      const before = await this.lock(id)
      if (before.isActive) {
        throw conflict(
          'ACADEMIC_TERM_ACTIVE',
          'Periode yang sedang aktif tidak dapat dihapus. Aktifkan periode lain terlebih dahulu.',
        )
      }
      await this.storage.delete(id)
      await this.record(actor, 'ACADEMIC_TERM_DELETED', id, termSnapshot(before))
    })
  }

  private toRecord(id: string, req: TermInput, actor: Principal): TermRecord {
    return {
      id,
      startYear: req.startYear,
      semester: req.semester,
      startDate: req.startDate,
      endDate: req.endDate,
      krsStartDate: emptyToNull(req.krsStartDate),
      krsEndDate: emptyToNull(req.krsEndDate),
      actorId: actor.userId,
      version: req.version,
    }
  }

  private async lock(id: string) {
    if (!isId(id)) throw termNotFound()
    const t = await this.storage.get(id, true)
    if (!t) throw termNotFound()
    return t
  }

  private today() {
    return localDate(this.clock.now(), this.cfg.timezone)
  }

  private fill(t: AcademicTermDto, today: string): AcademicTermDto {
    return { ...t, krsStatus: krsStatus(t.krsStartDate, t.krsEndDate, today) }
  }

  private record(actor: Principal, action: string, id: string, before?: unknown, after?: unknown) {
    return this.audit.record({
      actorId: actor.userId,
      action,
      entity: 'academic_term',
      entityId: id,
      before,
      after,
    })
  }
}
