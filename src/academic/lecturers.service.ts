import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AuditService } from '../audit/audit.service'
import { AuthService } from '../auth/auth.service'
import { isId, newId } from '../common/ids'
import { newPage, type PageParams } from '../common/pagination'
import { DOSEN_ROLE } from '../common/permissions'
import type { Principal } from '../common/principal'
import { conflict, fieldInvalid, notFound, versionConflict } from '../common/problem'
import { UsersService } from '../users/users.service'
import type {
  ActivationDto,
  CreateLecturerRequest,
  UpdateLecturerRequest,
} from './academic.schemas'
import { startActivation, trimOrNull } from './activation'
import {
  LecturersStorage,
  LecturerVersionConflict,
  NidnTaken,
  type LecturerRecord,
} from './lecturers.storage'

const lecturerNotFound = () => notFound('LECTURER_NOT_FOUND', 'Dosen tidak ditemukan.')

function mapErr(err: unknown): never {
  if (err instanceof NidnTaken) {
    throw conflict('LECTURER_NIDN_TAKEN', 'NIDN sudah dipakai dosen lain.').withField(
      'nidn',
      'NIDN sudah dipakai.',
    )
  }
  if (err instanceof LecturerVersionConflict) throw versionConflict()
  throw err
}

const snapshot = (r: LecturerRecord) => ({
  nidn: r.nidn,
  fullName: r.fullName,
  email: r.email,
  studyProgramId: r.studyProgramId,
  status: r.status,
})

@Injectable()
export class LecturersService {
  constructor(
    private readonly storage: LecturersStorage,
    private readonly users: UsersService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  async list(p: PageParams, studyProgramId: string, status: string) {
    if (studyProgramId && !isId(studyProgramId)) {
      throw fieldInvalid('studyProgramId', 'ID program studi tidak valid.')
    }
    if (!['', 'ACTIVE', 'INACTIVE'].includes(status))
      throw fieldInvalid('status', 'Status harus ACTIVE atau INACTIVE.')
    const { items, total } = await this.storage.list(p, studyProgramId, status)
    return newPage(items, p, total)
  }

  async get(id: string) {
    if (!isId(id)) throw lecturerNotFound()
    const l = await this.storage.get(id)
    if (!l) throw lecturerNotFound()
    return l
  }

  async create(actor: Principal, req: z.infer<typeof CreateLecturerRequest>) {
    const rec: LecturerRecord = {
      id: newId(),
      nidn: trimOrNull(req.nidn),
      fullName: req.fullName.trim(),
      email: trimOrNull(req.email),
      studyProgramId: trimOrNull(req.studyProgramId),
      status: 'ACTIVE',
      actorId: actor.userId,
      version: 0,
    }
    await this.storage.db.withTx(async () => {
      await this.checkStudyProgram(rec.studyProgramId)
      await this.storage.insert(rec).catch(mapErr)
      await this.record(actor, 'LECTURER_CREATED', rec.id, undefined, snapshot(rec))
    })
    return this.get(rec.id)
  }

  async update(actor: Principal, id: string, req: z.infer<typeof UpdateLecturerRequest>) {
    const rec: LecturerRecord = {
      id,
      nidn: trimOrNull(req.nidn),
      fullName: req.fullName.trim(),
      email: trimOrNull(req.email),
      studyProgramId: trimOrNull(req.studyProgramId),
      status: req.status,
      actorId: actor.userId,
      version: req.version,
    }
    await this.storage.db.withTx(async () => {
      if (!isId(id)) throw lecturerNotFound()
      const before = await this.storage.get(id, true)
      if (!before) throw lecturerNotFound()
      if (before.version !== rec.version) throw versionConflict()
      await this.checkStudyProgram(rec.studyProgramId)
      await this.storage.update(rec).catch(mapErr)
      if (before.userId)
        await this.users.updateLinkedAccount(actor, before.userId, rec.fullName, rec.email)
      await this.record(actor, 'LECTURER_UPDATED', id, before, snapshot(rec))
    })
    return this.get(id)
  }

  async createAccount(actor: Principal, id: string, username: string) {
    let activation!: ActivationDto
    let send: (() => void) | undefined
    await this.storage.db.withTx(async () => {
      if (!isId(id)) throw lecturerNotFound()
      const l = await this.storage.get(id, true)
      if (!l) throw lecturerNotFound()
      if (l.userId)
        throw conflict('LECTURER_ACCOUNT_EXISTS', 'Dosen ini sudah memiliki akun login.')
      const userId = await this.users.createLinkedAccount(actor, {
        username: username.trim(),
        fullName: l.fullName,
        email: l.email,
        roleCode: DOSEN_ROLE,
      })
      await this.storage.setUserId(id, userId, actor.userId)
      ;({ activation, send } = await startActivation(this.auth, actor, userId, l.email))
      await this.record(actor, 'LECTURER_ACCOUNT_CREATED', id, undefined, {
        userId,
        method: activation.method,
      })
    })
    send?.()
    return { lecturer: await this.get(id), activation }
  }

  private async checkStudyProgram(id: string | null) {
    if (id && !(await this.storage.studyProgramExists(id))) {
      throw fieldInvalid('studyProgramId', 'Program studi tidak ditemukan.')
    }
  }

  private record(actor: Principal, action: string, id: string, before?: unknown, after?: unknown) {
    return this.audit.record({
      actorId: actor.userId,
      action,
      entity: 'lecturer',
      entityId: id,
      before,
      after,
    })
  }
}
