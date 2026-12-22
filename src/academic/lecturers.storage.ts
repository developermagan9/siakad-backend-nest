import { Injectable } from '@nestjs/common'
import { sql, type RawBuilder } from 'kysely'
import { escapeLike, offset, orderBy, type PageParams } from '../common/pagination'
import { jsonTime, type DbTime } from '../common/time'
import { Database, duplicateKey } from '../database/database.service'
import type { LecturerDto, StudyProgramDto } from './academic.schemas'

type StudyProgramLevel = StudyProgramDto['level']

export const LECTURER_SORT = { fullName: 'l.full_name', nidn: 'l.nidn', status: 'l.status' }

export class NidnTaken extends Error {}
export class LecturerVersionConflict extends Error {}

export interface LecturerRecord {
  id: string
  nidn: string | null
  fullName: string
  email: string | null
  studyProgramId: string | null
  status: string
  actorId: string
  version: number
}

type Raw = {
  id: string
  nidn: string | null
  full_name: string
  email: string | null
  user_id: string | null
  sp_id: string | null
  sp_code: string | null
  sp_name: string | null
  sp_level: string | null
  status: LecturerDto['status']
  advisee_count: number
  created_at: DbTime
  updated_at: DbTime
  version: number
}

const SELECT = sql.raw(`
  SELECT BIN_TO_UUID(l.id) AS id, l.nidn, l.full_name, l.email, BIN_TO_UUID(l.user_id) AS user_id,
         BIN_TO_UUID(sp.id) AS sp_id, sp.code AS sp_code, sp.name AS sp_name, sp.level AS sp_level,
         l.status, (SELECT COUNT(*) FROM student st WHERE st.advisor_id = l.id) AS advisee_count,
         l.created_at, l.updated_at, l.version
    FROM lecturer l
    LEFT JOIN study_program sp ON sp.id = l.study_program_id`)

const toDto = (r: Raw): LecturerDto => ({
  id: r.id,
  nidn: r.nidn,
  fullName: r.full_name,
  email: r.email,
  userId: r.user_id,
  studyProgram: r.sp_id
    ? { id: r.sp_id, code: r.sp_code!, name: r.sp_name!, level: r.sp_level as StudyProgramLevel }
    : null,
  status: r.status,
  adviseeCount: Number(r.advisee_count),
  createdAt: jsonTime(r.created_at),
  updatedAt: jsonTime(r.updated_at),
  version: Number(r.version),
})

function mapDuplicate(err: unknown): never {
  if (duplicateKey(err) === 'uk_lecturer_nidn') throw new NidnTaken()
  throw err
}

@Injectable()
export class LecturersStorage {
  constructor(readonly db: Database) {}

  async list(p: PageParams, studyProgramId: string, status: string) {
    const where: RawBuilder<unknown>[] = []
    if (p.q) {
      const like = `%${escapeLike(p.q)}%`
      where.push(sql`(l.full_name LIKE ${like} OR l.nidn LIKE ${like} OR l.email LIKE ${like})`)
    }
    if (studyProgramId) where.push(sql`l.study_program_id = UUID_TO_BIN(${studyProgramId})`)
    if (status) where.push(sql`l.status = ${status}`)
    const whereSql = where.length ? sql` WHERE ${sql.join(where, sql` AND `)}` : sql``
    const total = Number(
      (await this.db.one(sql<{ n: number }>`SELECT COUNT(*) AS n FROM lecturer l${whereSql}`))?.n ??
        0,
    )
    if (total === 0) return { items: [], total }
    const rows = await this.db.rows(
      sql<Raw>`${SELECT}${whereSql} ORDER BY ${sql.raw(orderBy(p))}, l.id LIMIT ${p.size} OFFSET ${offset(p)}`,
    )
    return { items: rows.map(toDto), total }
  }

  async get(id: string, lock = false) {
    const r = await this.db.one(
      sql<Raw>`${SELECT} WHERE l.id = UUID_TO_BIN(${id})${lock ? sql` FOR UPDATE OF l` : sql``}`,
    )
    return r && toDto(r)
  }

  async insert(rec: LecturerRecord) {
    await this.db
      .exec(
        sql`
        INSERT INTO lecturer (id, nidn, full_name, email, study_program_id, status, created_by, updated_by)
        VALUES (UUID_TO_BIN(${rec.id}), ${rec.nidn}, ${rec.fullName}, ${rec.email}, UUID_TO_BIN(${rec.studyProgramId}),
                ${rec.status}, UUID_TO_BIN(${rec.actorId}), UUID_TO_BIN(${rec.actorId}))`,
      )
      .catch(mapDuplicate)
  }

  async update(rec: LecturerRecord) {
    const n = await this.db
      .exec(
        sql`
        UPDATE lecturer
           SET nidn = ${rec.nidn}, full_name = ${rec.fullName}, email = ${rec.email},
               study_program_id = UUID_TO_BIN(${rec.studyProgramId}), status = ${rec.status},
               updated_by = UUID_TO_BIN(${rec.actorId}), version = version + 1
         WHERE id = UUID_TO_BIN(${rec.id}) AND version = ${rec.version}`,
      )
      .catch(mapDuplicate)
    if (n === 0) throw new LecturerVersionConflict()
  }

  async studyProgramExists(id: string) {
    const r = await this.db.one(
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM study_program WHERE id = UUID_TO_BIN(${id})`,
    )
    return Number(r?.n ?? 0) > 0
  }

  async setUserId(id: string, userId: string, actorId: string) {
    await this.db.exec(sql`
      UPDATE lecturer SET user_id = UUID_TO_BIN(${userId}), updated_by = UUID_TO_BIN(${actorId}), version = version + 1
       WHERE id = UUID_TO_BIN(${id})`)
  }
}
