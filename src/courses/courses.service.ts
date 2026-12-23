import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AuditService } from '../audit/audit.service'
import { isId, newId } from '../common/ids'
import { newPage, type PageParams } from '../common/pagination'
import type { Principal } from '../common/principal'
import { conflict, fieldInvalid, notFound, versionConflict } from '../common/problem'
import type { CourseDto, CourseInput, CreateCourseRequest } from './courses.schemas'
import {
  CourseCodeTaken,
  CoursesStorage,
  CourseVersionConflict,
  type CourseFilter,
  type CourseRecord,
} from './courses.storage'

const courseNotFound = () => notFound('COURSE_NOT_FOUND', 'Mata kuliah tidak ditemukan.')

function mapErr(err: unknown): never {
  if (err instanceof CourseCodeTaken) {
    throw conflict('COURSE_CODE_TAKEN', 'Kode mata kuliah sudah dipakai.').withField(
      'code',
      'Kode mata kuliah sudah dipakai.',
    )
  }
  if (err instanceof CourseVersionConflict) throw versionConflict()
  throw err
}

const dedupe = (ids: string[] | undefined) => [
  ...new Set((ids ?? []).map((v) => v.trim().toLowerCase())),
]

const snapshot = (
  r: Omit<CourseRecord, 'id' | 'actorId' | 'version'>,
  prerequisiteIds: string[],
) => ({
  studyProgramId: r.studyProgramId,
  code: r.code,
  name: r.name,
  credits: r.credits,
  semester: r.semester,
  type: r.type,
  status: r.status,
  description: r.description,
  prerequisiteIds,
})

const courseSnapshot = (c: CourseDto) =>
  snapshot(
    { ...c, studyProgramId: c.studyProgram.id },
    c.prerequisites.map((p) => p.id),
  )

@Injectable()
export class CoursesService {
  constructor(
    private readonly storage: CoursesStorage,
    private readonly audit: AuditService,
  ) {}

  async list(p: PageParams, f: CourseFilter) {
    if (f.studyProgramId && !isId(f.studyProgramId)) {
      throw fieldInvalid('studyProgramId', 'ID program studi tidak valid.')
    }
    if (!['', 'WAJIB', 'PILIHAN'].includes(f.type))
      throw fieldInvalid('type', 'Jenis harus WAJIB atau PILIHAN.')
    if (!['', 'ACTIVE', 'INACTIVE'].includes(f.status)) {
      throw fieldInvalid('status', 'Status harus ACTIVE atau INACTIVE.')
    }
    const { items, total } = await this.storage.list(p, f)
    return newPage(items, p, total)
  }

  async get(id: string) {
    if (!isId(id)) throw courseNotFound()
    const c = await this.storage.get(id)
    if (!c) throw courseNotFound()
    return c
  }

  async create(actor: Principal, req: z.infer<typeof CreateCourseRequest>) {
    const rec = this.toRecord(newId(), { ...req, status: 'ACTIVE', version: 0 }, actor)
    const prerequisiteIds = dedupe(req.prerequisiteIds)
    await this.storage.db.withTx(async () => {
      await this.checkReferences(rec, prerequisiteIds)
      await this.storage.insert(rec).catch(mapErr)
      await this.storage.replacePrerequisites(rec.id, prerequisiteIds)
      await this.record(actor, 'COURSE_CREATED', rec.id, undefined, snapshot(rec, prerequisiteIds))
    })
    return this.get(rec.id)
  }

  async update(actor: Principal, id: string, req: CourseInput) {
    const rec = this.toRecord(id, req, actor)
    const prerequisiteIds = dedupe(req.prerequisiteIds)
    await this.storage.db.withTx(async () => {
      const before = await this.lock(id)
      if (before.version !== rec.version) throw versionConflict()
      await this.checkReferences(rec, prerequisiteIds)
      await this.storage.update(rec).catch(mapErr)
      await this.storage.replacePrerequisites(id, prerequisiteIds)
      await this.record(
        actor,
        'COURSE_UPDATED',
        id,
        courseSnapshot(before),
        snapshot(rec, prerequisiteIds),
      )
    })
    return this.get(id)
  }

  async delete(actor: Principal, id: string) {
    await this.storage.db.withTx(async () => {
      const before = await this.lock(id)
      if (before.requiredByCount > 0) {
        throw conflict(
          'COURSE_IN_USE',
          `Mata kuliah masih menjadi prasyarat ${before.requiredByCount} mata kuliah lain. Lepaskan prasyaratnya terlebih dahulu.`,
        )
      }
      await this.storage.delete(id)
      await this.record(actor, 'COURSE_DELETED', id, courseSnapshot(before))
    })
  }

  private async checkReferences(rec: CourseRecord, prerequisiteIds: string[]) {
    if (!(await this.storage.studyProgramExists(rec.studyProgramId))) {
      throw fieldInvalid('studyProgramId', 'Program studi tidak ditemukan.')
    }
    if (prerequisiteIds.includes(rec.id)) {
      throw fieldInvalid(
        'prerequisiteIds',
        'Mata kuliah tidak boleh menjadi prasyarat dirinya sendiri.',
      )
    }
    const existing = await this.storage.existingIds(prerequisiteIds)
    if (existing.size !== prerequisiteIds.length) {
      throw fieldInvalid(
        'prerequisiteIds',
        'Satu atau lebih mata kuliah prasyarat tidak ditemukan.',
      )
    }
    if (await this.storage.dependsOn(prerequisiteIds, rec.id)) {
      throw fieldInvalid(
        'prerequisiteIds',
        'Prasyarat membentuk lingkaran: salah satu prasyarat sudah bergantung pada mata kuliah ini.',
      )
    }
  }

  private toRecord(id: string, req: CourseInput, actor: Principal): CourseRecord {
    return {
      id,
      studyProgramId: req.studyProgramId,
      code: req.code.trim().toUpperCase(),
      name: req.name.trim(),
      credits: req.credits,
      semester: req.semester,
      type: req.type,
      status: req.status,
      description: req.description?.trim() || null,
      actorId: actor.userId,
      version: req.version,
    }
  }

  private async lock(id: string) {
    if (!isId(id)) throw courseNotFound()
    const c = await this.storage.get(id, true)
    if (!c) throw courseNotFound()
    return c
  }

  private record(actor: Principal, action: string, id: string, before?: unknown, after?: unknown) {
    return this.audit.record({
      actorId: actor.userId,
      action,
      entity: 'course',
      entityId: id,
      before,
      after,
    })
  }
}
