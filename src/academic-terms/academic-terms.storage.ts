import { Injectable } from '@nestjs/common'
import { sql, type RawBuilder } from 'kysely'
import { escapeLike, offset, orderBy, type PageParams } from '../common/pagination'
import { jsonTime, type DbTime } from '../common/time'
import { bool, Database, duplicateKey } from '../database/database.service'
import type { AcademicTermDto, SemesterValue } from './academic-terms.schemas'
import { academicYearLabel, termName } from './rules'

export const TERM_SORT = { code: 't.code', startDate: 't.start_date' }

export class PeriodTaken extends Error {}
export class ActiveTaken extends Error {}
export class TermVersionConflict extends Error {}

export interface TermRecord {
  id: string
  startYear: number
  semester: SemesterValue
  startDate: string
  endDate: string
  krsStartDate: string | null
  krsEndDate: string | null
  actorId: string
  version: number
}

type Raw = {
  id: string
  code: string
  start_year: number
  semester: SemesterValue
  start_date: string
  end_date: string
  krs_start_date: string | null
  krs_end_date: string | null
  is_active: number
  created_at: DbTime
  updated_at: DbTime
  version: number
}

const SELECT = sql.raw(`
  SELECT BIN_TO_UUID(t.id) AS id, t.code, t.start_year, t.semester, t.start_date, t.end_date,
         t.krs_start_date, t.krs_end_date, t.is_active, t.created_at, t.updated_at, t.version
    FROM academic_term t`)

const toDto = (r: Raw): AcademicTermDto => ({
  id: r.id,
  code: r.code,
  startYear: r.start_year,
  academicYear: academicYearLabel(r.start_year),
  semester: r.semester,
  name: termName(r.semester, r.start_year),
  startDate: r.start_date,
  endDate: r.end_date,
  krsStartDate: r.krs_start_date,
  krsEndDate: r.krs_end_date,
  isActive: bool(r.is_active),
  krsStatus: 'NOT_SCHEDULED',
  createdAt: jsonTime(r.created_at),
  updatedAt: jsonTime(r.updated_at),
  version: Number(r.version),
})

function mapDuplicate(err: unknown): never {
  const key = duplicateKey(err)
  if (key === 'uk_academic_term_period' || key === 'uk_academic_term_code') throw new PeriodTaken()
  if (key === 'uk_academic_term_active') throw new ActiveTaken()
  throw err
}

@Injectable()
export class AcademicTermsStorage {
  constructor(readonly db: Database) {}

  async list(p: PageParams, startYear: number, semester: string) {
    const where: RawBuilder<unknown>[] = []
    if (p.q) {
      const like = `%${escapeLike(p.q)}%`
      where.push(
        sql`(t.code LIKE ${like} OR CONCAT(t.start_year, '/', t.start_year + 1) LIKE ${like})`,
      )
    }
    if (startYear > 0) where.push(sql`t.start_year = ${startYear}`)
    if (semester) where.push(sql`t.semester = ${semester}`)
    const whereSql = where.length ? sql` WHERE ${sql.join(where, sql` AND `)}` : sql``
    const total = Number(
      (await this.db.one(sql<{ n: number }>`SELECT COUNT(*) AS n FROM academic_term t${whereSql}`))
        ?.n ?? 0,
    )
    if (total === 0) return { items: [], total }
    const rows = await this.db.rows(
      sql<Raw>`${SELECT}${whereSql} ORDER BY ${sql.raw(orderBy(p))}, t.id LIMIT ${p.size} OFFSET ${offset(p)}`,
    )
    return { items: rows.map(toDto), total }
  }

  async get(id: string, lock = false) {
    const r = await this.db.one(
      sql<Raw>`${SELECT} WHERE t.id = UUID_TO_BIN(${id})${lock ? sql` FOR UPDATE` : sql``}`,
    )
    return r && toDto(r)
  }

  async getActive(lock = false) {
    const r = await this.db.one(
      sql<Raw>`${SELECT} WHERE t.is_active = 1${lock ? sql` FOR UPDATE` : sql``}`,
    )
    return r && toDto(r)
  }

  async insert(rec: TermRecord) {
    await this.db
      .exec(
        sql`
        INSERT INTO academic_term (id, start_year, semester, start_date, end_date, krs_start_date, krs_end_date,
                                   created_by, updated_by)
        VALUES (UUID_TO_BIN(${rec.id}), ${rec.startYear}, ${rec.semester}, ${rec.startDate}, ${rec.endDate},
                ${rec.krsStartDate}, ${rec.krsEndDate}, UUID_TO_BIN(${rec.actorId}), UUID_TO_BIN(${rec.actorId}))`,
      )
      .catch(mapDuplicate)
  }

  async update(rec: TermRecord) {
    const n = await this.db
      .exec(
        sql`
        UPDATE academic_term
           SET start_year = ${rec.startYear}, semester = ${rec.semester}, start_date = ${rec.startDate},
               end_date = ${rec.endDate}, krs_start_date = ${rec.krsStartDate}, krs_end_date = ${rec.krsEndDate},
               updated_by = UUID_TO_BIN(${rec.actorId}), version = version + 1
         WHERE id = UUID_TO_BIN(${rec.id}) AND version = ${rec.version}`,
      )
      .catch(mapDuplicate)
    if (n === 0) throw new TermVersionConflict()
  }

  async setActive(id: string, active: boolean, actorId: string) {
    await this.db
      .exec(
        sql`
        UPDATE academic_term SET is_active = ${active}, updated_by = UUID_TO_BIN(${actorId}), version = version + 1
         WHERE id = UUID_TO_BIN(${id})`,
      )
      .catch(mapDuplicate)
  }

  async delete(id: string) {
    await this.db.exec(sql`DELETE FROM academic_term WHERE id = UUID_TO_BIN(${id})`)
  }
}
