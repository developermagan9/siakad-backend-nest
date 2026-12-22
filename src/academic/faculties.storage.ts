import { Injectable } from '@nestjs/common'
import { sql } from 'kysely'
import { jsonTime, type DbTime } from '../common/time'
import { Database, duplicateKey } from '../database/database.service'
import type { FacultyDto, StudyProgramDto } from './academic.schemas'

export class CodeTaken extends Error {}
export class FacultyVersionConflict extends Error {}

type FacultyRaw = {
  id: string
  code: string
  name: string
  created_at: DbTime
  updated_at: DbTime
  version: number
}
type ProgramRaw = {
  id: string
  faculty_id: string
  faculty_code: string
  faculty_name: string
  code: string
  name: string
  level: StudyProgramDto['level']
  student_count: number
  lecturer_count: number
  created_at: DbTime
  updated_at: DbTime
  version: number
}

const FACULTY = sql.raw(
  `SELECT BIN_TO_UUID(id) AS id, code, name, created_at, updated_at, version FROM faculty`,
)
const PROGRAM = sql.raw(`
  SELECT BIN_TO_UUID(sp.id) AS id, BIN_TO_UUID(sp.faculty_id) AS faculty_id,
         f.code AS faculty_code, f.name AS faculty_name, sp.code, sp.name, sp.level,
         (SELECT COUNT(*) FROM student st WHERE st.study_program_id = sp.id) AS student_count,
         (SELECT COUNT(*) FROM lecturer l WHERE l.study_program_id = sp.id) AS lecturer_count,
         sp.created_at, sp.updated_at, sp.version
    FROM study_program sp
    JOIN faculty f ON f.id = sp.faculty_id`)

const toFaculty = (r: FacultyRaw, studyPrograms: StudyProgramDto[] = []): FacultyDto => ({
  id: r.id,
  code: r.code,
  name: r.name,
  studyPrograms,
  createdAt: jsonTime(r.created_at),
  updatedAt: jsonTime(r.updated_at),
  version: Number(r.version),
})

const toProgram = (r: ProgramRaw): StudyProgramDto => ({
  id: r.id,
  facultyId: r.faculty_id,
  facultyCode: r.faculty_code,
  facultyName: r.faculty_name,
  code: r.code,
  name: r.name,
  level: r.level,
  studentCount: Number(r.student_count),
  lecturerCount: Number(r.lecturer_count),
  createdAt: jsonTime(r.created_at),
  updatedAt: jsonTime(r.updated_at),
  version: Number(r.version),
})

function mapDuplicate(err: unknown): never {
  const key = duplicateKey(err)
  if (key === 'uk_faculty_code' || key === 'uk_study_program_code') throw new CodeTaken()
  throw err
}

@Injectable()
export class FacultiesStorage {
  constructor(readonly db: Database) {}

  async listFaculties() {
    const rows = await this.db.rows(sql<FacultyRaw>`${FACULTY} ORDER BY code`)
    const programs = await this.listStudyPrograms('')
    return rows.map((r) =>
      toFaculty(
        r,
        programs.filter((p) => p.facultyId === r.id),
      ),
    )
  }

  async getFaculty(id: string, lock = false) {
    const r = await this.db.one(
      sql<FacultyRaw>`${FACULTY} WHERE id = UUID_TO_BIN(${id})${lock ? sql` FOR UPDATE` : sql``}`,
    )
    return r && toFaculty(r, await this.listStudyPrograms(id))
  }

  async insertFaculty(id: string, code: string, name: string, actorId: string) {
    await this.db
      .exec(
        sql`
        INSERT INTO faculty (id, code, name, created_by, updated_by)
        VALUES (UUID_TO_BIN(${id}), ${code}, ${name}, UUID_TO_BIN(${actorId}), UUID_TO_BIN(${actorId}))`,
      )
      .catch(mapDuplicate)
  }

  async updateFaculty(id: string, code: string, name: string, version: number, actorId: string) {
    const n = await this.db
      .exec(
        sql`
        UPDATE faculty SET code = ${code}, name = ${name}, updated_by = UUID_TO_BIN(${actorId}), version = version + 1
         WHERE id = UUID_TO_BIN(${id}) AND version = ${version}`,
      )
      .catch(mapDuplicate)
    if (n === 0) throw new FacultyVersionConflict()
  }

  async deleteFaculty(id: string) {
    await this.db.exec(sql`DELETE FROM faculty WHERE id = UUID_TO_BIN(${id})`)
  }

  async listStudyPrograms(facultyId: string) {
    const where = facultyId ? sql` WHERE sp.faculty_id = UUID_TO_BIN(${facultyId})` : sql``
    return (await this.db.rows(sql<ProgramRaw>`${PROGRAM}${where} ORDER BY f.code, sp.code`)).map(
      toProgram,
    )
  }

  async getStudyProgram(id: string, lock = false) {
    const r = await this.db.one(
      sql<ProgramRaw>`${PROGRAM} WHERE sp.id = UUID_TO_BIN(${id})${lock ? sql` FOR UPDATE OF sp` : sql``}`,
    )
    return r && toProgram(r)
  }

  async insertStudyProgram(
    id: string,
    facultyId: string,
    code: string,
    name: string,
    level: string,
    actorId: string,
  ) {
    await this.db
      .exec(
        sql`
        INSERT INTO study_program (id, faculty_id, code, name, level, created_by, updated_by)
        VALUES (UUID_TO_BIN(${id}), UUID_TO_BIN(${facultyId}), ${code}, ${name}, ${level},
                UUID_TO_BIN(${actorId}), UUID_TO_BIN(${actorId}))`,
      )
      .catch(mapDuplicate)
  }

  async updateStudyProgram(
    id: string,
    facultyId: string,
    code: string,
    name: string,
    level: string,
    version: number,
    actorId: string,
  ) {
    const n = await this.db
      .exec(
        sql`
        UPDATE study_program
           SET faculty_id = UUID_TO_BIN(${facultyId}), code = ${code}, name = ${name}, level = ${level},
               updated_by = UUID_TO_BIN(${actorId}), version = version + 1
         WHERE id = UUID_TO_BIN(${id}) AND version = ${version}`,
      )
      .catch(mapDuplicate)
    if (n === 0) throw new FacultyVersionConflict()
  }

  async deleteStudyProgram(id: string) {
    await this.db.exec(sql`DELETE FROM study_program WHERE id = UUID_TO_BIN(${id})`)
  }
}
