import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createRole,
  createUser,
  enabled,
  SUPER_PASS,
  SUPER_USER,
  TestEnv,
  type Client,
  type Resp,
} from './harness'

const codes = (r: Resp) => (r.body.items as { code: string }[]).map((x) => x.code)

describe.runIf(enabled)('mata kuliah', () => {
  let e: TestEnv
  let admin: Client
  let ti: string
  let si: string

  const course = async (body: Record<string, unknown>) => {
    const r = await admin.do('POST', '/api/v1/courses', {
      studyProgramId: ti,
      credits: 3,
      semester: 1,
      type: 'WAJIB',
      ...body,
    })
    if (r.status !== 201) throw new Error(`create course: ${r.status} ${r.text}`)
    return r.body
  }

  beforeEach(async () => {
    e = await TestEnv.create()
    await e.seedSuperAdmin()
    admin = e.client()
    await admin.mustLogin(SUPER_USER, SUPER_PASS)
    const f = await admin.do('POST', '/api/v1/faculties', {
      code: 'FST',
      name: 'Fakultas Sains dan Teknologi',
    })
    const program = async (code: string, name: string) =>
      (
        await admin.do('POST', '/api/v1/study-programs', {
          facultyId: f.body.id,
          code,
          name,
          level: 'S1',
        })
      ).body.id
    ti = await program('TI', 'Informatika')
    si = await program('SI', 'Sistem Informasi')
  })

  afterEach(async () => {
    await e.close()
  })

  it('CRUD, validasi, filter, dan audit', async () => {
    const alpro = await course({ code: 'INF101', name: 'Algoritma dan Pemrograman', credits: 4 })
    expect(alpro).toMatchObject({
      code: 'INF101',
      credits: 4,
      semester: 1,
      type: 'WAJIB',
      status: 'ACTIVE',
      description: null,
      prerequisites: [],
      requiredByCount: 0,
      version: 0,
      studyProgram: { id: ti, code: 'TI', name: 'Informatika', level: 'S1' },
    })
    await course({
      code: 'INF201',
      name: 'Struktur Data',
      semester: 2,
      prerequisiteIds: [alpro.id],
    })
    await course({
      code: 'SI105',
      name: 'Sistem Informasi Manajemen',
      studyProgramId: si,
      type: 'PILIHAN',
      credits: 2,
    })

    const dup = await admin.do('POST', '/api/v1/courses', {
      studyProgramId: ti,
      code: 'INF101',
      name: 'X',
      credits: 3,
      semester: 1,
      type: 'WAJIB',
    })
    expect([dup.status, dup.code]).toEqual([409, 'COURSE_CODE_TAKEN'])
    expect(dup.fieldErr('code')).toBe('Kode mata kuliah sudah dipakai.')
    const bad = await admin.do('POST', '/api/v1/courses', {
      studyProgramId: 'x',
      code: 'a b',
      name: '',
      credits: 0,
      semester: 15,
      type: 'INTI',
      prerequisiteIds: ['zzz'],
    })
    expect(bad.code).toBe('VALIDATION_ERROR')
    for (const f of [
      'studyProgramId',
      'code',
      'name',
      'credits',
      'semester',
      'type',
      'prerequisiteIds[0]',
    ]) {
      expect(bad.fieldErr(f), f).toBeTruthy()
    }
    const unknownProgram = await admin.do('POST', '/api/v1/courses', {
      studyProgramId: '00000000-0000-0000-0000-000000000000',
      code: 'X1',
      name: 'X',
      credits: 3,
      semester: 1,
      type: 'WAJIB',
    })
    expect(unknownProgram.fieldErr('studyProgramId')).toBe('Program studi tidak ditemukan.')

    expect(codes(await admin.do('GET', '/api/v1/courses'))).toEqual(['INF101', 'INF201', 'SI105'])
    const checks: Record<string, string[]> = {
      [`/api/v1/courses?studyProgramId=${si}`]: ['SI105'],
      '/api/v1/courses?type=PILIHAN': ['SI105'],
      '/api/v1/courses?semester=2': ['INF201'],
      '/api/v1/courses?q=struktur': ['INF201'],
      '/api/v1/courses?sort=credits,desc': ['INF101', 'INF201', 'SI105'],
      '/api/v1/courses?sort=name,asc&size=1&page=2': ['INF201'],
    }
    for (const [path, want] of Object.entries(checks))
      expect(codes(await admin.do('GET', path)), path).toEqual(want)
    expect((await admin.do('GET', '/api/v1/courses?semester=0')).fieldErr('semester')).toBe(
      'Semester harus 1–14.',
    )
    expect((await admin.do('GET', '/api/v1/courses?type=INTI')).code).toBe('VALIDATION_ERROR')
    expect((await admin.do('GET', '/api/v1/courses?sort=description,asc')).status).toBe(400)

    const upd = await admin.do('PATCH', `/api/v1/courses/${alpro.id}`, {
      studyProgramId: ti,
      code: 'INF101',
      name: 'Algoritma dan Pemrograman',
      credits: 4,
      semester: 1,
      type: 'WAJIB',
      status: 'INACTIVE',
      description: '  Dasar pemrograman  ',
      version: 0,
    })
    expect(upd.status).toBe(200)
    expect(upd.body).toMatchObject({
      status: 'INACTIVE',
      description: 'Dasar pemrograman',
      version: 1,
      requiredByCount: 1,
    })
    const stale = await admin.do('PATCH', `/api/v1/courses/${alpro.id}`, {
      studyProgramId: ti,
      code: 'INF101',
      name: 'Basi',
      credits: 4,
      semester: 1,
      type: 'WAJIB',
      status: 'ACTIVE',
      version: 0,
    })
    expect(stale.code).toBe('VERSION_CONFLICT')
    expect(codes(await admin.do('GET', '/api/v1/courses?status=INACTIVE'))).toEqual(['INF101'])
    expect((await admin.do('GET', '/api/v1/courses/bukan-uuid')).code).toBe('COURSE_NOT_FOUND')

    for (const [action, want] of Object.entries({ COURSE_CREATED: 3, COURSE_UPDATED: 1 })) {
      expect(
        await e.count("SELECT COUNT(*) FROM audit_log WHERE entity = 'course' AND action = ?", [
          action,
        ]),
        action,
      ).toBe(want)
    }
  })

  it('prasyarat: diri sendiri, tidak ada, lingkaran, dan hapus', async () => {
    const a = await course({ code: 'A1', name: 'A' })
    const b = await course({ code: 'B1', name: 'B', prerequisiteIds: [a.id] })
    const c = await course({
      code: 'C1',
      name: 'C',
      prerequisiteIds: [b.id, b.id, a.id.toUpperCase()],
    })
    expect(c.prerequisites.map((p: { code: string }) => p.code)).toEqual(['A1', 'B1'])
    expect(c.prerequisites[0]).toEqual({ id: a.id, code: 'A1', name: 'A', credits: 3 })

    const base = {
      studyProgramId: ti,
      code: 'A1',
      name: 'A',
      credits: 3,
      semester: 1,
      type: 'WAJIB',
      status: 'ACTIVE',
    }
    const self = await admin.do('PATCH', `/api/v1/courses/${a.id}`, {
      ...base,
      prerequisiteIds: [a.id],
      version: 0,
    })
    expect(self.fieldErr('prerequisiteIds')).toBe(
      'Mata kuliah tidak boleh menjadi prasyarat dirinya sendiri.',
    )
    const cycle = await admin.do('PATCH', `/api/v1/courses/${a.id}`, {
      ...base,
      prerequisiteIds: [c.id],
      version: 0,
    })
    expect(cycle.fieldErr('prerequisiteIds')).toMatch(/^Prasyarat membentuk lingkaran/)
    const missing = await admin.do('PATCH', `/api/v1/courses/${a.id}`, {
      ...base,
      prerequisiteIds: ['01938a70-0000-7000-8000-000000000000'],
      version: 0,
    })
    expect(missing.fieldErr('prerequisiteIds')).toBe(
      'Satu atau lebih mata kuliah prasyarat tidak ditemukan.',
    )

    expect((await admin.do('GET', `/api/v1/courses/${a.id}`)).body.requiredByCount).toBe(2)
    const inUse = await admin.do('DELETE', `/api/v1/courses/${a.id}`)
    expect([inUse.status, inUse.code]).toEqual([409, 'COURSE_IN_USE'])
    expect(inUse.body.detail).toContain('2 mata kuliah lain')

    expect((await admin.do('DELETE', `/api/v1/courses/${c.id}`)).status).toBe(204)
    const cleared = await admin.do('PATCH', `/api/v1/courses/${b.id}`, {
      ...base,
      code: 'B1',
      name: 'B',
      prerequisiteIds: [],
      version: 0,
    })
    expect(cleared.body.prerequisites).toEqual([])
    expect((await admin.do('DELETE', `/api/v1/courses/${a.id}`)).status).toBe(204)
    expect((await admin.do('GET', `/api/v1/courses/${a.id}`)).code).toBe('COURSE_NOT_FOUND')
    expect(await e.count('SELECT COUNT(*) FROM course_prerequisite')).toBe(0)
    expect(
      await e.count(
        "SELECT COUNT(*) FROM audit_log WHERE entity = 'course' AND action = 'COURSE_DELETED'",
      ),
    ).toBe(2)
  })

  it('izin mata kuliah', async () => {
    const a = await course({ code: 'A1', name: 'A' })
    const viewer = await createRole(admin, 'VIEWER_MK', 'Lihat Mata Kuliah', ['course:read'])
    await createUser(admin, 'staf.mk', 'Staf', '', 'Sementara123', [viewer.id])
    const staf = await e.loginFresh('staf.mk', 'Sementara123', 'MataKuliah2026')
    expect((await staf.do('GET', '/api/v1/courses')).status).toBe(200)
    expect((await staf.do('GET', `/api/v1/courses/${a.id}`)).status).toBe(200)
    const post = await staf.do('POST', '/api/v1/courses', {
      studyProgramId: ti,
      code: 'B1',
      name: 'B',
      credits: 3,
      semester: 1,
      type: 'WAJIB',
    })
    expect(post.code).toBe('FORBIDDEN')
    expect((await staf.do('DELETE', `/api/v1/courses/${a.id}`)).code).toBe('FORBIDDEN')

    await createUser(admin, 'tanpa.izin', 'Tanpa Izin', '', 'Sementara123')
    const none = await e.loginFresh('tanpa.izin', 'Sementara123', 'TanpaIzin2026')
    expect((await none.do('GET', '/api/v1/courses')).code).toBe('FORBIDDEN')
    expect((await e.client().do('GET', '/api/v1/courses')).status).toBe(401)
    expect((await admin.do('GET', '/api/v1/me')).body.permissions).toEqual(
      expect.arrayContaining(['course:read', 'course:write']),
    )
  })
})
