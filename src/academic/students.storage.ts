import { Injectable } from '@nestjs/common'
import { sql, type RawBuilder } from 'kysely'
import { escapeLike, offset, orderBy, type PageParams } from '../common/pagination'
import { jsonTime, jsonTimeOrNull, toDate, type DbTime } from '../common/time'
import { bool, Database, duplicateKey } from '../database/database.service'
import type { StudentDetailDto, StudentSummaryDto } from './academic.schemas'

export const STUDENT_SORT = {
  nim: 'st.nim',
  fullName: 'st.full_name',
  entryYear: 'st.entry_year',
  status: 'st.status',
}

export class NimTaken extends Error {}
export class StudentVersionConflict extends Error {}

export interface StudentRecord {
  id: string
  userId: string
  nim: string
  fullName: string
  studyProgramId: string
  entryYear: number
  status: string
  gender: string | null
  birthPlace: string | null
  birthDate: string | null
  phone: string | null
  address: string | null
  advisorId: string | null
  actorId: string
  version: number
}

export interface StudentFilter {
  studyProgramId: string
  entryYear: number
  status: string
  advisorId: string
}

type Level = StudentSummaryDto['studyProgram']['level']

type DetailRaw = {
  id: string
  user_id: string
  nim: string
  full_name: string
  email: string | null
  sp_id: string
  sp_code: string
  sp_name: string
  sp_level: Level
  faculty_id: string
  faculty_code: string
  faculty_name: string
  entry_year: number
  status: StudentDetailDto['status']
  gender: 'L' | 'P' | null
  birth_place: string | null
  birth_date: string | null
  phone: string | null
  address: string | null
  advisor_id: string | null
  advisor_name: string | null
  advisor_nidn: string | null
  advisor_email: string | null
  account_status: 'ACTIVE' | 'DISABLED'
  must_change_password: number
  locked_until: DbTime | null
  last_login_at: DbTime | null
  created_at: DbTime
  updated_at: DbTime
  version: number
}

const DETAIL = sql.raw(`
  SELECT BIN_TO_UUID(st.id) AS id, BIN_TO_UUID(st.user_id) AS user_id, st.nim, st.full_name, u.email,
         BIN_TO_UUID(sp.id) AS sp_id, sp.code AS sp_code, sp.name AS sp_name, sp.level AS sp_level,
         BIN_TO_UUID(f.id) AS faculty_id, f.code AS faculty_code, f.name AS faculty_name,
         st.entry_year, st.status, st.gender, st.birth_place, st.birth_date, st.phone, st.address,
         BIN_TO_UUID(l.id) AS advisor_id, l.full_name AS advisor_name, l.nidn AS advisor_nidn,
         l.email AS advisor_email,
         u.status AS account_status, u.must_change_password, u.locked_until, u.last_login_at,
         st.created_at, st.updated_at, st.version
    FROM student st
    JOIN app_user u ON u.id = st.user_id
    JOIN study_program sp ON sp.id = st.study_program_id
    JOIN faculty f ON f.id = sp.faculty_id
    LEFT JOIN lecturer l ON l.id = st.advisor_id`)

const toDetail = (r: DetailRaw, now: Date): StudentDetailDto => ({
  id: r.id,
  userId: r.user_id,
  nim: r.nim,
  fullName: r.full_name,
  email: r.email,
  studyProgram: { id: r.sp_id, code: r.sp_code, name: r.sp_name, level: r.sp_level },
  faculty: { id: r.faculty_id, code: r.faculty_code, name: r.faculty_name },
  entryYear: r.entry_year,
  status: r.status,
  gender: r.gender,
  birthPlace: r.birth_place,
  birthDate: r.birth_date,
  phone: r.phone,
  address: r.address,
  advisor: r.advisor_id
    ? {
        id: r.advisor_id,
        fullName: r.advisor_name ?? '',
        nidn: r.advisor_nidn,
        email: r.advisor_email,
      }
    : null,
  account: {
    status: r.account_status,
    locked: r.locked_until !== null && now < toDate(r.locked_until),
    mustChangePassword: bool(r.must_change_password),
    lastLoginAt: jsonTimeOrNull(r.last_login_at),
  },
  createdAt: jsonTime(r.created_at),
  updatedAt: jsonTime(r.updated_at),
  version: Number(r.version),
})

@Injectable()
export class StudentsStorage {
  constructor(readonly db: Database) {}

  async list(p: PageParams, f: StudentFilter) {
    const where: RawBuilder<unknown>[] = []
    if (p.q) {
      const like = `%${escapeLike(p.q)}%`
      where.push(sql`(st.nim LIKE ${like} OR st.full_name LIKE ${like})`)
    }
    if (f.studyProgramId) where.push(sql`st.study_program_id = UUID_TO_BIN(${f.studyProgramId})`)
    if (f.entryYear > 0) where.push(sql`st.entry_year = ${f.entryYear}`)
    if (f.status) where.push(sql`st.status = ${f.status}`)
    if (f.advisorId) where.push(sql`st.advisor_id = UUID_TO_BIN(${f.advisorId})`)
    const whereSql = where.length ? sql` WHERE ${sql.join(where, sql` AND `)}` : sql``
    const total = Number(
      (await this.db.one(sql<{ n: number }>`SELECT COUNT(*) AS n FROM student st${whereSql}`))?.n ??
        0,
    )
    if (total === 0) return { items: [], total }
    const rows = await this.db.rows(sql<{
      id: string
      nim: string
      full_name: string
      sp_id: string
      sp_code: string
      sp_name: string
      sp_level: Level
      entry_year: number
      status: StudentSummaryDto['status']
      advisor_name: string | null
    }>`
      SELECT BIN_TO_UUID(st.id) AS id, st.nim, st.full_name,
             BIN_TO_UUID(sp.id) AS sp_id, sp.code AS sp_code, sp.name AS sp_name, sp.level AS sp_level,
             st.entry_year, st.status, l.full_name AS advisor_name
        FROM student st
        JOIN study_program sp ON sp.id = st.study_program_id
        LEFT JOIN lecturer l ON l.id = st.advisor_id${whereSql}
       ORDER BY ${sql.raw(orderBy(p))}, st.id LIMIT ${p.size} OFFSET ${offset(p)}`)
    const items: StudentSummaryDto[] = rows.map((r) => ({
      id: r.id,
      nim: r.nim,
      fullName: r.full_name,
      studyProgram: { id: r.sp_id, code: r.sp_code, name: r.sp_name, level: r.sp_level },
      entryYear: r.entry_year,
      status: r.status,
      advisorName: r.advisor_name,
    }))
    return { items, total }
  }

  async get(id: string, now: Date) {
    const r = await this.db.one(sql<DetailRaw>`${DETAIL} WHERE st.id = UUID_TO_BIN(${id})`)
    return r && toDetail(r, now)
  }

  async getByUserId(userId: string, now: Date) {
    const r = await this.db.one(sql<DetailRaw>`${DETAIL} WHERE st.user_id = UUID_TO_BIN(${userId})`)
    return r && toDetail(r, now)
  }

  async getForUpdate(id: string) {
    const r = await this.db.one(sql<{ id: string; user_id: string; nim: string; version: number }>`
      SELECT BIN_TO_UUID(id) AS id, BIN_TO_UUID(user_id) AS user_id, nim, version
        FROM student WHERE id = UUID_TO_BIN(${id}) FOR UPDATE`)
    return r && { id: r.id, userId: r.user_id, nim: r.nim, version: Number(r.version) }
  }

  async insert(rec: StudentRecord) {
    try {
      await this.db.exec(sql`
        INSERT INTO student (id, user_id, nim, full_name, study_program_id, entry_year, status, gender,
                             birth_place, birth_date, phone, address, advisor_id, created_by, updated_by)
        VALUES (UUID_TO_BIN(${rec.id}), UUID_TO_BIN(${rec.userId}), ${rec.nim}, ${rec.fullName},
                UUID_TO_BIN(${rec.studyProgramId}), ${rec.entryYear}, ${rec.status}, ${rec.gender},
                ${rec.birthPlace}, ${rec.birthDate}, ${rec.phone}, ${rec.address}, UUID_TO_BIN(${rec.advisorId}),
                UUID_TO_BIN(${rec.actorId}), UUID_TO_BIN(${rec.actorId}))`)
    } catch (err) {
      if (duplicateKey(err) === 'uk_student_nim') throw new NimTaken()
      throw err
    }
  }

  async update(rec: StudentRecord) {
    const n = await this.db.exec(sql`
      UPDATE student
         SET full_name = ${rec.fullName}, study_program_id = UUID_TO_BIN(${rec.studyProgramId}),
             entry_year = ${rec.entryYear}, status = ${rec.status}, gender = ${rec.gender},
             birth_place = ${rec.birthPlace}, birth_date = ${rec.birthDate}, phone = ${rec.phone},
             address = ${rec.address}, advisor_id = UUID_TO_BIN(${rec.advisorId}),
             updated_by = UUID_TO_BIN(${rec.actorId}), version = version + 1
       WHERE id = UUID_TO_BIN(${rec.id}) AND version = ${rec.version}`)
    if (n === 0) throw new StudentVersionConflict()
  }

  private async exists(query: RawBuilder<{ n: number }>) {
    return Number((await this.db.one(query))?.n ?? 0) > 0
  }

  studyProgramExists(id: string) {
    return this.exists(sql`SELECT COUNT(*) AS n FROM study_program WHERE id = UUID_TO_BIN(${id})`)
  }

  lecturerExists(id: string) {
    return this.exists(sql`SELECT COUNT(*) AS n FROM lecturer WHERE id = UUID_TO_BIN(${id})`)
  }

  nimExists(nim: string) {
    return this.exists(sql`SELECT COUNT(*) AS n FROM student WHERE nim = ${nim}`)
  }
}
