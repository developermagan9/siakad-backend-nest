import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AuditService } from '../audit/audit.service'
import { isId, newId } from '../common/ids'
import type { Principal } from '../common/principal'
import { conflict, fieldInvalid, notFound, versionConflict } from '../common/problem'
import type {
  CreateFacultyRequest,
  CreateStudyProgramRequest,
  UpdateFacultyRequest,
  UpdateStudyProgramRequest,
} from './academic.schemas'
import { CodeTaken, FacultiesStorage, FacultyVersionConflict } from './faculties.storage'

const normCode = (s: string) => s.trim().toUpperCase()
const facultyNotFound = () => notFound('FACULTY_NOT_FOUND', 'Fakultas tidak ditemukan.')
const programNotFound = () => notFound('STUDY_PROGRAM_NOT_FOUND', 'Program studi tidak ditemukan.')

function mapErr(message: string) {
  return (err: unknown): never => {
    if (err instanceof CodeTaken) throw conflict('CODE_TAKEN', message).withField('code', message)
    if (err instanceof FacultyVersionConflict) throw versionConflict()
    throw err
  }
}

@Injectable()
export class FacultiesService {
  constructor(
    private readonly storage: FacultiesStorage,
    private readonly audit: AuditService,
  ) {}

  faculties() {
    return this.storage.listFaculties()
  }

  studyPrograms(facultyId: string) {
    if (facultyId && !isId(facultyId)) throw fieldInvalid('facultyId', 'ID fakultas tidak valid.')
    return this.storage.listStudyPrograms(facultyId)
  }

  async createFaculty(actor: Principal, req: z.infer<typeof CreateFacultyRequest>) {
    const id = newId()
    const code = normCode(req.code)
    const name = req.name.trim()
    await this.storage.db.withTx(async () => {
      await this.storage
        .insertFaculty(id, code, name, actor.userId)
        .catch(mapErr('Kode fakultas sudah dipakai.'))
      await this.record(actor, 'FACULTY_CREATED', 'faculty', id, undefined, { code, name })
    })
    return (await this.storage.getFaculty(id))!
  }

  async updateFaculty(actor: Principal, id: string, req: z.infer<typeof UpdateFacultyRequest>) {
    const code = normCode(req.code)
    const name = req.name.trim()
    await this.storage.db.withTx(async () => {
      const before = await this.lockFaculty(id)
      if (before.version !== req.version) throw versionConflict()
      await this.storage
        .updateFaculty(id, code, name, req.version, actor.userId)
        .catch(mapErr('Kode fakultas sudah dipakai.'))
      await this.record(
        actor,
        'FACULTY_UPDATED',
        'faculty',
        id,
        { code: before.code, name: before.name },
        { code, name },
      )
    })
    return (await this.storage.getFaculty(id))!
  }

  async deleteFaculty(actor: Principal, id: string) {
    await this.storage.db.withTx(async () => {
      const before = await this.lockFaculty(id)
      if (before.studyPrograms.length > 0) {
        throw conflict(
          'FACULTY_IN_USE',
          `Fakultas masih memiliki ${before.studyPrograms.length} program studi. Hapus atau pindahkan program studinya terlebih dahulu.`,
        )
      }
      await this.storage.deleteFaculty(id)
      await this.record(actor, 'FACULTY_DELETED', 'faculty', id, {
        code: before.code,
        name: before.name,
      })
    })
  }

  async createStudyProgram(actor: Principal, req: z.infer<typeof CreateStudyProgramRequest>) {
    const id = newId()
    const code = normCode(req.code)
    const name = req.name.trim()
    await this.storage.db.withTx(async () => {
      if (!(await this.storage.getFaculty(req.facultyId)))
        throw fieldInvalid('facultyId', 'Fakultas tidak ditemukan.')
      await this.storage
        .insertStudyProgram(id, req.facultyId, code, name, req.level, actor.userId)
        .catch(mapErr('Kode program studi sudah dipakai.'))
      await this.record(actor, 'STUDY_PROGRAM_CREATED', 'study_program', id, undefined, {
        facultyId: req.facultyId,
        code,
        name,
        level: req.level,
      })
    })
    return (await this.storage.getStudyProgram(id))!
  }

  async updateStudyProgram(
    actor: Principal,
    id: string,
    req: z.infer<typeof UpdateStudyProgramRequest>,
  ) {
    const code = normCode(req.code)
    const name = req.name.trim()
    await this.storage.db.withTx(async () => {
      const before = await this.lockStudyProgram(id)
      if (before.version !== req.version) throw versionConflict()
      if (!(await this.storage.getFaculty(req.facultyId)))
        throw fieldInvalid('facultyId', 'Fakultas tidak ditemukan.')
      await this.storage
        .updateStudyProgram(id, req.facultyId, code, name, req.level, req.version, actor.userId)
        .catch(mapErr('Kode program studi sudah dipakai.'))
      await this.record(
        actor,
        'STUDY_PROGRAM_UPDATED',
        'study_program',
        id,
        { facultyId: before.facultyId, code: before.code, name: before.name, level: before.level },
        { facultyId: req.facultyId, code, name, level: req.level },
      )
    })
    return (await this.storage.getStudyProgram(id))!
  }

  async deleteStudyProgram(actor: Principal, id: string) {
    await this.storage.db.withTx(async () => {
      const before = await this.lockStudyProgram(id)
      if (before.studentCount > 0 || before.lecturerCount > 0) {
        throw conflict(
          'STUDY_PROGRAM_IN_USE',
          `Program studi masih dipakai oleh ${before.studentCount} mahasiswa dan ${before.lecturerCount} dosen.`,
        )
      }
      await this.storage.deleteStudyProgram(id)
      await this.record(actor, 'STUDY_PROGRAM_DELETED', 'study_program', id, {
        code: before.code,
        name: before.name,
      })
    })
  }

  private async lockFaculty(id: string) {
    if (!isId(id)) throw facultyNotFound()
    const f = await this.storage.getFaculty(id, true)
    if (!f) throw facultyNotFound()
    return f
  }

  private async lockStudyProgram(id: string) {
    if (!isId(id)) throw programNotFound()
    const sp = await this.storage.getStudyProgram(id, true)
    if (!sp) throw programNotFound()
    return sp
  }

  private record(
    actor: Principal,
    action: string,
    entity: string,
    id: string,
    before?: unknown,
    after?: unknown,
  ) {
    return this.audit.record({ actorId: actor.userId, action, entity, entityId: id, before, after })
  }
}
