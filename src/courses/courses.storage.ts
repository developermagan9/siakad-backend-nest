import { Injectable } from '@nestjs/common'
import { sql, type RawBuilder } from 'kysely'
import type { StudyProgramDto } from '../academic/academic.schemas'
import { escapeLike, offset, orderBy, type PageParams } from '../common/pagination'
import { jsonTime, type DbTime } from '../common/time'
import { Database, duplicateKey } from '../database/database.service'
import { uuids } from '../users/users.storage'
import type { CourseDto, CourseRefDto } from './courses.schemas'

export const COURSE_SORT = {
  code: 'c.code',
  name: 'c.name',
  semester: 'c.semester',
  credits: 'c.credits',
}

export class CourseCodeTaken extends Error {}
export class CourseVersionConflict extends Error {}

export interface CourseRecord {
  id: string
  studyProgramId: string
  code: string
  name: string
  credits: number
  semester: number
  type: string
  status: string
  description: string | null
  actorId: string
  version: number
}

export interface CourseFilter {
  studyProgramId: string
  type: string
  status: string
  semester: number
}

type Raw = {
  id: string
  sp_id: string
  sp_code: string
  sp_name: string
  sp_level: StudyProgramDto['level']
  code: string
  name: string
  credits: number
  semester: number
  type: CourseDto['type']
  status: CourseDto['status']
  description: string | null
  required_by_count: number
  created_at: DbTime
  updated_at: DbTime
  version: number
}

const SELECT = sql.raw(`
  SELECT BIN_TO_UUID(c.id) AS id, BIN_TO_UUID(sp.id) AS sp_id, sp.code AS sp_code, sp.name AS sp_name,
         sp.level AS sp_level, c.code, c.name, c.credits, c.semester, c.type, c.status, c.description,
         (SELECT COUNT(*) FROM course_prerequisite cp WHERE cp.prerequisite_id = c.id) AS required_by_count,
         c.created_at, c.updated_at, c.version
    FROM course c
    JOIN study_program sp ON sp.id = c.study_program_id`)

const toDto = (r: Raw, prerequisites: CourseRefDto[]): CourseDto => ({
  id: r.id,
  studyProgram: { id: r.sp_id, code: r.sp_code, name: r.sp_name, level: r.sp_level },
  code: r.code,
  name: r.name,
  credits: r.credits,
  semester: r.semester,
  type: r.type,
  status: r.status,
  description: r.description,
  prerequisites,
  requiredByCount: Number(r.required_by_count),
  createdAt: jsonTime(r.created_at),
  updatedAt: jsonTime(r.updated_at),
  version: Number(r.version),
})

function mapDuplicate(err: unknown): never {
  if (duplicateKey(err) === 'uk_course_code') throw new CourseCodeTaken()
  throw err
}

@Injectable()
export class CoursesStorage {
  constructor(readonly db: Database) {}

  async list(p: PageParams, f: CourseFilter) {
    const where: RawBuilder<unknown>[] = []
    if (p.q) {
      const like = `%${escapeLike(p.q)}%`
      where.push(sql`(c.code LIKE ${like} OR c.name LIKE ${like})`)
    }
    if (f.studyProgramId) where.push(sql`c.study_program_id = UUID_TO_BIN(${f.studyProgramId})`)
    if (f.type) where.push(sql`c.type = ${f.type}`)
    if (f.status) where.push(sql`c.status = ${f.status}`)
    if (f.semester > 0) where.push(sql`c.semester = ${f.semester}`)
    const whereSql = where.length ? sql` WHERE ${sql.join(where, sql` AND `)}` : sql``
    const total = Number(
      (await this.db.one(sql<{ n: number }>`SELECT COUNT(*) AS n FROM course c${whereSql}`))?.n ??
        0,
    )
    if (total === 0) return { items: [], total }
    const rows = await this.db.rows(
      sql<Raw>`${SELECT}${whereSql} ORDER BY ${sql.raw(orderBy(p))}, c.id LIMIT ${p.size} OFFSET ${offset(p)}`,
    )
    const prereqs = await this.prerequisitesOf(rows.map((r) => r.id))
    return { items: rows.map((r) => toDto(r, prereqs.get(r.id) ?? [])), total }
  }

  async get(id: string, lock = false) {
    const r = await this.db.one(
      sql<Raw>`${SELECT} WHERE c.id = UUID_TO_BIN(${id})${lock ? sql` FOR UPDATE OF c` : sql``}`,
    )
    if (!r) return undefined
    return toDto(r, (await this.prerequisitesOf([id])).get(id) ?? [])
  }

  private async prerequisitesOf(courseIds: string[]) {
    const out = new Map<string, CourseRefDto[]>()
    if (courseIds.length === 0) return out
    const rows = await this.db.rows(sql<CourseRefDto & { course_id: string }>`
      SELECT BIN_TO_UUID(cp.course_id) AS course_id, BIN_TO_UUID(p.id) AS id, p.code, p.name, p.credits
        FROM course_prerequisite cp JOIN course p ON p.id = cp.prerequisite_id
       WHERE cp.course_id IN (${uuids(courseIds)})
       ORDER BY p.code`)
    for (const { course_id, ...ref } of rows)
      out.set(course_id, [...(out.get(course_id) ?? []), ref])
    return out
  }

  async existingIds(ids: string[]) {
    if (ids.length === 0) return new Set<string>()
    const rows = await this.db.rows(
      sql<{ id: string }>`SELECT BIN_TO_UUID(id) AS id FROM course WHERE id IN (${uuids(ids)})`,
    )
    return new Set(rows.map((r) => r.id))
  }

  async dependsOn(prerequisiteIds: string[], courseId: string) {
    if (prerequisiteIds.length === 0) return false
    const r = await this.db.one(sql<{ n: number }>`
      WITH RECURSIVE ancestors (id) AS (
        SELECT id FROM course WHERE id IN (${uuids(prerequisiteIds)})
        UNION
        SELECT cp.prerequisite_id FROM course_prerequisite cp JOIN ancestors a ON cp.course_id = a.id
      )
      SELECT COUNT(*) AS n FROM ancestors WHERE id = UUID_TO_BIN(${courseId})`)
    return Number(r?.n ?? 0) > 0
  }

  async studyProgramExists(id: string) {
    const r = await this.db.one(
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM study_program WHERE id = UUID_TO_BIN(${id})`,
    )
    return Number(r?.n ?? 0) > 0
  }

  async insert(rec: CourseRecord) {
    await this.db
      .exec(
        sql`
        INSERT INTO course (id, study_program_id, code, name, credits, semester, type, status, description,
                            created_by, updated_by)
        VALUES (UUID_TO_BIN(${rec.id}), UUID_TO_BIN(${rec.studyProgramId}), ${rec.code}, ${rec.name}, ${rec.credits},
                ${rec.semester}, ${rec.type}, ${rec.status}, ${rec.description},
                UUID_TO_BIN(${rec.actorId}), UUID_TO_BIN(${rec.actorId}))`,
      )
      .catch(mapDuplicate)
  }

  async update(rec: CourseRecord) {
    const n = await this.db
      .exec(
        sql`
        UPDATE course
           SET study_program_id = UUID_TO_BIN(${rec.studyProgramId}), code = ${rec.code}, name = ${rec.name},
               credits = ${rec.credits}, semester = ${rec.semester}, type = ${rec.type}, status = ${rec.status},
               description = ${rec.description}, updated_by = UUID_TO_BIN(${rec.actorId}), version = version + 1
         WHERE id = UUID_TO_BIN(${rec.id}) AND version = ${rec.version}`,
      )
      .catch(mapDuplicate)
    if (n === 0) throw new CourseVersionConflict()
  }

  async replacePrerequisites(courseId: string, prerequisiteIds: string[]) {
    await this.db.exec(
      sql`DELETE FROM course_prerequisite WHERE course_id = UUID_TO_BIN(${courseId})`,
    )
    if (prerequisiteIds.length === 0) return
    const values = sql.join(
      prerequisiteIds.map((p) => sql`(UUID_TO_BIN(${courseId}), UUID_TO_BIN(${p}))`),
    )
    await this.db.exec(
      sql`INSERT INTO course_prerequisite (course_id, prerequisite_id) VALUES ${values}`,
    )
  }

  async delete(id: string) {
    await this.db.exec(sql`DELETE FROM course WHERE id = UUID_TO_BIN(${id})`)
  }
}
