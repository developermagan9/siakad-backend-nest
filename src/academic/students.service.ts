import { Inject, Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AuditService } from '../audit/audit.service'
import { AuthService } from '../auth/auth.service'
import { CLOCK, type Clock } from '../common/clock'
import { isId, newId } from '../common/ids'
import { newPage, type PageParams } from '../common/pagination'
import { MAHASISWA_ROLE } from '../common/permissions'
import type { Principal } from '../common/principal'
import { AppError, conflict, fieldInvalid, notFound, versionConflict } from '../common/problem'
import { UsersService } from '../users/users.service'
import type { ActivationDto, CreateStudentRequest, UpdateStudentRequest } from './academic.schemas'
import { startActivation, trimOrNull } from './activation'
import {
  NimTaken,
  StudentsStorage,
  StudentVersionConflict,
  type StudentFilter,
  type StudentRecord,
} from './students.storage'

const STATUSES = ['ACTIVE', 'LEAVE', 'GRADUATED', 'DROPPED_OUT', 'INACTIVE']
const studentNotFound = () => notFound('STUDENT_NOT_FOUND', 'Mahasiswa tidak ditemukan.')
const profileNotFound = () =>
  notFound('STUDENT_PROFILE_NOT_FOUND', 'Akun ini tidak terhubung dengan data mahasiswa.')
const nimTaken = () =>
  conflict('STUDENT_NIM_TAKEN', 'NIM sudah terdaftar.').withField('nim', 'NIM sudah terdaftar.')

const snapshot = (r: StudentRecord, email: string | null) => ({
  nim: r.nim,
  fullName: r.fullName,
  email,
  studyProgramId: r.studyProgramId,
  entryYear: r.entryYear,
  status: r.status,
  gender: r.gender,
  birthPlace: r.birthPlace,
  birthDate: r.birthDate,
  phone: r.phone,
  address: r.address,
  advisorId: r.advisorId,
})

type Optional = Pick<
  z.infer<typeof CreateStudentRequest>,
  'gender' | 'birthPlace' | 'birthDate' | 'phone' | 'address' | 'advisorId'
>

const optionalFields = (req: Optional) => ({
  gender: trimOrNull(req.gender),
  birthPlace: trimOrNull(req.birthPlace),
  birthDate: trimOrNull(req.birthDate),
  phone: trimOrNull(req.phone),
  address: trimOrNull(req.address),
  advisorId: trimOrNull(req.advisorId),
})

@Injectable()
export class StudentsService {
  constructor(
    private readonly storage: StudentsStorage,
    private readonly users: UsersService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(p: PageParams, f: StudentFilter) {
    if (f.studyProgramId && !isId(f.studyProgramId)) {
      throw fieldInvalid('studyProgramId', 'ID program studi tidak valid.')
    }
    if (f.advisorId && !isId(f.advisorId))
      throw fieldInvalid('advisorId', 'ID dosen wali tidak valid.')
    if (f.status && !STATUSES.includes(f.status))
      throw fieldInvalid('status', 'Status mahasiswa tidak dikenal.')
    const { items, total } = await this.storage.list(p, f)
    return newPage(items, p, total)
  }

  async get(id: string) {
    if (!isId(id)) throw studentNotFound()
    const d = await this.storage.get(id, this.clock.now())
    if (!d) throw studentNotFound()
    return d
  }

  async mine(p: Principal) {
    if (!p.studentId) throw profileNotFound()
    const d = await this.storage.getByUserId(p.userId, this.clock.now())
    if (!d) throw profileNotFound()
    delete d.account
    return d
  }

  async create(actor: Principal, req: z.infer<typeof CreateStudentRequest>) {
    const nim = req.nim.trim()
    const email = trimOrNull(req.email)
    const rec: StudentRecord = {
      id: newId(),
      userId: '',
      nim,
      fullName: req.fullName.trim(),
      studyProgramId: req.studyProgramId,
      entryYear: req.entryYear,
      status: 'ACTIVE',
      ...optionalFields(req),
      actorId: actor.userId,
      version: 0,
    }
    let activation!: ActivationDto
    let send: (() => void) | undefined
    await this.storage.db.withTx(async () => {
      await this.checkReferences(rec.studyProgramId, rec.advisorId)
      if (await this.storage.nimExists(nim)) throw nimTaken()
      try {
        rec.userId = await this.users.createLinkedAccount(actor, {
          username: nim,
          fullName: rec.fullName,
          email,
          roleCode: MAHASISWA_ROLE,
        })
      } catch (err) {
        if (err instanceof AppError && err.code === 'USER_USERNAME_TAKEN') {
          throw conflict(
            'STUDENT_NIM_TAKEN',
            'NIM sudah dipakai sebagai username akun lain.',
          ).withField('nim', 'NIM sudah dipakai sebagai username akun lain.')
        }
        throw err
      }
      try {
        await this.storage.insert(rec)
      } catch (err) {
        if (err instanceof NimTaken) throw nimTaken()
        throw err
      }
      ;({ activation, send } = await startActivation(this.auth, actor, rec.userId, email))
      await this.record(actor, 'STUDENT_CREATED', rec.id, undefined, snapshot(rec, email))
    })
    send?.()
    return { student: await this.get(rec.id), activation }
  }

  async update(actor: Principal, id: string, req: z.infer<typeof UpdateStudentRequest>) {
    const email = trimOrNull(req.email)
    await this.storage.db.withTx(async () => {
      if (!isId(id)) throw studentNotFound()
      const row = await this.storage.getForUpdate(id)
      if (!row) throw studentNotFound()
      if (row.version !== req.version) throw versionConflict()
      const before = (await this.storage.get(id, this.clock.now()))!
      const rec: StudentRecord = {
        id,
        userId: row.userId,
        nim: row.nim,
        fullName: req.fullName.trim(),
        studyProgramId: req.studyProgramId,
        entryYear: req.entryYear,
        status: req.status,
        ...optionalFields(req),
        actorId: actor.userId,
        version: req.version,
      }
      await this.checkReferences(rec.studyProgramId, rec.advisorId)
      try {
        await this.storage.update(rec)
      } catch (err) {
        if (err instanceof StudentVersionConflict) throw versionConflict()
        throw err
      }
      await this.users.updateLinkedAccount(actor, row.userId, rec.fullName, email)
      delete before.account
      await this.record(actor, 'STUDENT_UPDATED', id, before, snapshot(rec, email))
    })
    return this.get(id)
  }

  async resendActivation(actor: Principal, id: string) {
    let activation!: ActivationDto
    let send: (() => void) | undefined
    await this.storage.db.withTx(async () => {
      if (!isId(id)) throw studentNotFound()
      if (!(await this.storage.getForUpdate(id))) throw studentNotFound()
      const d = (await this.storage.get(id, this.clock.now()))!
      ;({ activation, send } = await startActivation(this.auth, actor, d.userId, d.email))
      await this.record(actor, 'STUDENT_ACTIVATION_RESENT', id, undefined, {
        method: activation.method,
      })
    })
    send?.()
    return activation
  }

  private async checkReferences(studyProgramId: string, advisorId: string | null) {
    if (!(await this.storage.studyProgramExists(studyProgramId))) {
      throw fieldInvalid('studyProgramId', 'Program studi tidak ditemukan.')
    }
    if (advisorId && !(await this.storage.lecturerExists(advisorId))) {
      throw fieldInvalid('advisorId', 'Dosen wali tidak ditemukan.')
    }
  }

  private record(actor: Principal, action: string, id: string, before?: unknown, after?: unknown) {
    return this.audit.record({
      actorId: actor.userId,
      action,
      entity: 'student',
      entityId: id,
      before,
      after,
    })
  }
}
