import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localDate } from '../../src/academic-terms/rules'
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

const DAY = 24 * 60 * 60_000
const codes = (r: Resp) => (r.body.items as { code: string }[]).map((x) => x.code)

async function created(c: Client, path: string, body: Record<string, unknown>) {
  const r = await c.do('POST', path, body)
  if (r.status !== 201) throw new Error(`POST ${path}: ${r.status} ${r.text}`)
  return r
}

describe.runIf(enabled)('ruang kuliah dan periode akademik', () => {
  let e: TestEnv
  let admin: Client

  beforeEach(async () => {
    e = await TestEnv.create()
    await e.seedSuperAdmin()
    admin = e.client()
    await admin.mustLogin(SUPER_USER, SUPER_PASS)
  })

  afterEach(async () => {
    await e.close()
  })

  it('CRUD ruang, validasi, dan audit', async () => {
    const k201 = await created(admin, '/api/v1/rooms', {
      code: 'K-201',
      name: 'Ruang Kuliah 201',
      building: 'Gedung K',
      floor: 2,
      capacity: 40,
      type: 'KELAS',
      notes: 'Proyektor, AC',
    })
    expect(k201.body).toMatchObject({ status: 'ACTIVE', version: 0, floor: 2 })
    const lab = await created(admin, '/api/v1/rooms', {
      code: 'LAB-KOM1',
      name: 'Lab Komputer 1',
      building: 'Gedung K',
      capacity: 30,
      type: 'LAB',
    })
    expect(lab.body).toMatchObject({ floor: null, notes: null })
    await created(admin, '/api/v1/rooms', {
      code: 'AULA-1',
      name: 'Aula Utama',
      building: 'Gedung Pusat',
      floor: 0,
      capacity: 300,
      type: 'AULA',
    })

    const dup = await admin.do('POST', '/api/v1/rooms', {
      code: 'K-201',
      name: 'X',
      building: 'Y',
      capacity: 10,
      type: 'KELAS',
    })
    expect([dup.status, dup.code]).toEqual([409, 'ROOM_CODE_TAKEN'])
    expect(dup.fieldErr('code')).toBe('Kode ruang sudah dipakai.')
    const bad = await admin.do('POST', '/api/v1/rooms', {
      code: 'k 201',
      name: '',
      building: '',
      floor: 200,
      capacity: 0,
      type: 'GUDANG',
    })
    expect(bad.code).toBe('VALIDATION_ERROR')
    for (const f of ['code', 'name', 'building', 'floor', 'capacity', 'type'])
      expect(bad.fieldErr(f), f).toBeTruthy()

    expect(codes(await admin.do('GET', '/api/v1/rooms'))).toEqual(['AULA-1', 'K-201', 'LAB-KOM1'])
    const checks: Record<string, string[]> = {
      '/api/v1/rooms?type=LAB': ['LAB-KOM1'],
      '/api/v1/rooms?minCapacity=100': ['AULA-1'],
      '/api/v1/rooms?q=gedung%20k': ['K-201', 'LAB-KOM1'],
      '/api/v1/rooms?sort=capacity,desc': ['AULA-1', 'K-201', 'LAB-KOM1'],
      '/api/v1/rooms?q=komputer&type=LAB': ['LAB-KOM1'],
      '/api/v1/rooms?sort=capacity,asc&size=1&page=1': ['K-201'],
    }
    for (const [path, want] of Object.entries(checks))
      expect(codes(await admin.do('GET', path)), path).toEqual(want)
    expect((await admin.do('GET', '/api/v1/rooms?size=1')).body).toMatchObject({
      totalItems: 3,
      totalPages: 3,
    })
    expect((await admin.do('GET', '/api/v1/rooms?type=GUDANG')).code).toBe('VALIDATION_ERROR')
    expect((await admin.do('GET', '/api/v1/rooms?minCapacity=abc')).code).toBe('VALIDATION_ERROR')
    expect((await admin.do('GET', '/api/v1/rooms?sort=notes,asc')).status).toBe(400)

    const id = k201.body.id
    const base = {
      code: 'K-201',
      name: 'Ruang Kuliah 201',
      building: 'Gedung K',
      capacity: 45,
      type: 'KELAS',
    }
    const upd = await admin.do('PATCH', `/api/v1/rooms/${id}`, {
      ...base,
      floor: 2,
      status: 'INACTIVE',
      notes: null,
      version: 0,
    })
    expect(upd.status).toBe(200)
    expect(upd.body).toMatchObject({ version: 1, capacity: 45, status: 'INACTIVE', notes: null })
    const stale = await admin.do('PATCH', `/api/v1/rooms/${id}`, {
      ...base,
      name: 'Basi',
      status: 'ACTIVE',
      version: 0,
    })
    expect(stale.code).toBe('VERSION_CONFLICT')
    const taken = await admin.do('PATCH', `/api/v1/rooms/${id}`, {
      ...base,
      code: 'LAB-KOM1',
      status: 'ACTIVE',
      version: 1,
    })
    expect(taken.code).toBe('ROOM_CODE_TAKEN')
    expect(codes(await admin.do('GET', '/api/v1/rooms?status=INACTIVE'))).toHaveLength(1)

    expect((await admin.do('GET', `/api/v1/rooms/${id}`)).status).toBe(200)
    expect((await admin.do('GET', '/api/v1/rooms/bukan-uuid')).code).toBe('ROOM_NOT_FOUND')
    expect((await admin.do('GET', '/api/v1/rooms/01938a70-0000-7000-8000-000000000000')).code).toBe(
      'ROOM_NOT_FOUND',
    )
    expect((await admin.do('DELETE', `/api/v1/rooms/${id}`)).status).toBe(204)
    expect((await admin.do('GET', `/api/v1/rooms/${id}`)).code).toBe('ROOM_NOT_FOUND')
    expect((await admin.do('DELETE', `/api/v1/rooms/${id}`)).code).toBe('ROOM_NOT_FOUND')

    for (const [action, want] of Object.entries({
      ROOM_CREATED: 3,
      ROOM_UPDATED: 1,
      ROOM_DELETED: 1,
    })) {
      expect(
        await e.count("SELECT COUNT(*) FROM audit_log WHERE entity = 'room' AND action = ?", [
          action,
        ]),
        action,
      ).toBe(want)
    }
    expect(await e.count("SELECT COUNT(*) FROM audit_log WHERE entity = 'room'")).toBe(5)
  })

  it('izin ruang', async () => {
    const room = await created(admin, '/api/v1/rooms', {
      code: 'K-101',
      name: 'Ruang 101',
      building: 'Gedung K',
      capacity: 40,
      type: 'KELAS',
    })
    const viewer = await createRole(admin, 'VIEWER_RUANG', 'Lihat Ruang', ['room:read'])
    await createUser(admin, 'staf.ruang', 'Staf Ruang', '', 'Sementara123', [viewer.id])
    const staf = await e.loginFresh('staf.ruang', 'Sementara123', 'RuangKuliah2026')
    expect((await staf.do('GET', '/api/v1/rooms')).status).toBe(200)
    expect((await staf.do('GET', `/api/v1/rooms/${room.body.id}`)).status).toBe(200)
    const post = await staf.do('POST', '/api/v1/rooms', {
      code: 'K-102',
      name: 'R',
      building: 'G',
      capacity: 10,
      type: 'KELAS',
    })
    expect(post.code).toBe('FORBIDDEN')
    expect((await staf.do('DELETE', `/api/v1/rooms/${room.body.id}`)).code).toBe('FORBIDDEN')

    await createUser(admin, 'tanpa.izin', 'Tanpa Izin', '', 'Sementara123')
    const none = await e.loginFresh('tanpa.izin', 'Sementara123', 'TanpaIzin2026')
    expect((await none.do('GET', '/api/v1/rooms')).code).toBe('FORBIDDEN')
    expect((await e.client().do('GET', '/api/v1/rooms')).status).toBe(401)
  })

  it('CRUD periode akademik, aktivasi, dan audit', async () => {
    expect((await admin.do('GET', '/api/v1/academic-terms/active')).code).toBe(
      'ACTIVE_ACADEMIC_TERM_NOT_FOUND',
    )
    const ganjil = await created(admin, '/api/v1/academic-terms', {
      startYear: 2026,
      semester: 'GANJIL',
      startDate: '2026-09-01',
      endDate: '2027-01-31',
      krsStartDate: '2026-08-15',
      krsEndDate: '2026-08-31',
    })
    expect(ganjil.body).toMatchObject({
      code: '20261',
      name: 'Ganjil 2026/2027',
      academicYear: '2026/2027',
      isActive: false,
      version: 0,
      krsStartDate: '2026-08-15',
    })
    const genap = await created(admin, '/api/v1/academic-terms', {
      startYear: 2026,
      semester: 'GENAP',
      startDate: '2027-02-15',
      endDate: '2027-07-15',
      krsStartDate: null,
      krsEndDate: null,
    })
    expect(genap.body).toMatchObject({
      code: '20262',
      krsStatus: 'NOT_SCHEDULED',
      krsStartDate: null,
    })

    const dup = await admin.do('POST', '/api/v1/academic-terms', {
      startYear: 2026,
      semester: 'GANJIL',
      startDate: '2026-09-02',
      endDate: '2027-01-30',
    })
    expect(dup.code).toBe('ACADEMIC_TERM_EXISTS')
    expect(dup.fieldErr('semester')).toBe('Periode Ganjil 2026/2027 sudah ada.')
    const bad = await admin.do('POST', '/api/v1/academic-terms', {
      startYear: 1999,
      semester: 'SISIPAN',
      startDate: '01-09-2026',
      endDate: '',
    })
    for (const f of ['startYear', 'semester', 'startDate', 'endDate'])
      expect(bad.fieldErr(f), f).toBeTruthy()
    const term2027 = {
      startYear: 2027,
      semester: 'GANJIL',
      startDate: '2027-09-01',
      endDate: '2028-01-31',
    }
    const crossField: Record<string, Record<string, unknown>> = {
      endDate: { ...term2027, endDate: '2027-08-01' },
      krsStartDate: { ...term2027, krsEndDate: '2027-08-31' },
      krsEndDate: { ...term2027, krsStartDate: '2027-08-15', krsEndDate: '2028-02-01' },
    }
    for (const [field, body] of Object.entries(crossField)) {
      const r = await admin.do('POST', '/api/v1/academic-terms', body)
      expect([r.code, Boolean(r.fieldErr(field))], field).toEqual(['VALIDATION_ERROR', true])
    }

    await created(admin, '/api/v1/academic-terms', {
      startYear: 2025,
      semester: 'GENAP',
      startDate: '2026-02-15',
      endDate: '2026-07-15',
    })
    const checks: Record<string, string[]> = {
      '/api/v1/academic-terms': ['20262', '20261', '20252'],
      '/api/v1/academic-terms?semester=GANJIL': ['20261'],
      '/api/v1/academic-terms?startYear=2025': ['20252'],
      '/api/v1/academic-terms?q=2026%2F2027': ['20262', '20261'],
      '/api/v1/academic-terms?sort=startDate,asc': ['20252', '20261', '20262'],
      '/api/v1/academic-terms?size=1&page=1': ['20261'],
    }
    for (const [path, want] of Object.entries(checks))
      expect(codes(await admin.do('GET', path)), path).toEqual(want)
    expect((await admin.do('GET', '/api/v1/academic-terms?semester=SISIPAN')).code).toBe(
      'VALIDATION_ERROR',
    )
    expect((await admin.do('GET', '/api/v1/academic-terms?startYear=abc')).code).toBe(
      'VALIDATION_ERROR',
    )
    expect((await admin.do('GET', '/api/v1/academic-terms?sort=semester,asc')).status).toBe(400)

    const [ganjilId, genapId] = [ganjil.body.id, genap.body.id]
    const act = await admin.do('POST', `/api/v1/academic-terms/${ganjilId}/activate`)
    expect(act.body.isActive).toBe(true)
    expect((await admin.do('GET', '/api/v1/academic-terms/active')).body.code).toBe('20261')
    expect((await admin.do('POST', `/api/v1/academic-terms/${genapId}/activate`)).status).toBe(200)
    expect((await admin.do('GET', '/api/v1/academic-terms/active')).body.code).toBe('20262')
    expect((await admin.do('GET', `/api/v1/academic-terms/${ganjilId}`)).body.isActive).toBe(false)
    expect(await e.count('SELECT COUNT(*) FROM academic_term WHERE is_active = 1')).toBe(1)
    const before = (await admin.do('GET', `/api/v1/academic-terms/${genapId}`)).body.version
    expect(
      (await admin.do('POST', `/api/v1/academic-terms/${genapId}/activate`)).body.version,
    ).toBe(before)

    const g = await admin.do('GET', `/api/v1/academic-terms/${ganjilId}`)
    const sameDates = {
      startYear: 2026,
      semester: 'GANJIL',
      startDate: '2026-09-01',
      endDate: '2027-01-31',
    }
    const upd = await admin.do('PATCH', `/api/v1/academic-terms/${ganjilId}`, {
      ...sameDates,
      krsStartDate: null,
      krsEndDate: null,
      version: g.body.version,
    })
    expect(upd.status).toBe(200)
    expect(upd.body.krsStatus).toBe('NOT_SCHEDULED')
    expect(upd.body.version).not.toBe(g.body.version)
    const stale = await admin.do('PATCH', `/api/v1/academic-terms/${ganjilId}`, {
      ...sameDates,
      version: g.body.version,
    })
    expect(stale.code).toBe('VERSION_CONFLICT')
    const taken = await admin.do('PATCH', `/api/v1/academic-terms/${ganjilId}`, {
      ...sameDates,
      semester: 'GENAP',
      version: upd.body.version,
    })
    expect(taken.code).toBe('ACADEMIC_TERM_EXISTS')

    expect((await admin.do('DELETE', `/api/v1/academic-terms/${genapId}`)).code).toBe(
      'ACADEMIC_TERM_ACTIVE',
    )
    expect((await admin.do('DELETE', `/api/v1/academic-terms/${ganjilId}`)).status).toBe(204)
    expect((await admin.do('GET', `/api/v1/academic-terms/${ganjilId}`)).code).toBe(
      'ACADEMIC_TERM_NOT_FOUND',
    )
    expect((await admin.do('GET', '/api/v1/academic-terms/bukan-uuid')).code).toBe(
      'ACADEMIC_TERM_NOT_FOUND',
    )
    const ghost = await admin.do(
      'POST',
      '/api/v1/academic-terms/01938a70-0000-7000-8000-000000000000/activate',
    )
    expect(ghost.code).toBe('ACADEMIC_TERM_NOT_FOUND')

    const audits = {
      ACADEMIC_TERM_CREATED: 3,
      ACADEMIC_TERM_UPDATED: 1,
      ACADEMIC_TERM_ACTIVATED: 2,
      ACADEMIC_TERM_DELETED: 1,
    }
    for (const [action, want] of Object.entries(audits)) {
      const n = await e.count(
        "SELECT COUNT(*) FROM audit_log WHERE entity = 'academic_term' AND action = ?",
        [action],
      )
      expect(n, action).toBe(want)
    }
    expect(await e.count("SELECT COUNT(*) FROM audit_log WHERE entity = 'academic_term'")).toBe(7)
  })

  it('status KRS mengikuti jam (Asia/Jakarta)', async () => {
    const day = (offset: number) =>
      localDate(new Date(e.clock.now().getTime() + offset * DAY), 'Asia/Jakarta')
    const term = await created(admin, '/api/v1/academic-terms', {
      startYear: 2026,
      semester: 'GANJIL',
      startDate: day(6),
      endDate: day(150),
      krsStartDate: day(3),
      krsEndDate: day(5),
    })
    const status = async () =>
      (await admin.do('GET', `/api/v1/academic-terms/${term.body.id}`)).body.krsStatus
    expect(term.body.krsStatus).toBe('UPCOMING')
    e.clock.advance(4 * DAY)
    expect(await status()).toBe('OPEN')
    e.clock.advance(3 * DAY)
    expect(await status()).toBe('CLOSED')
  })

  it('izin periode akademik', async () => {
    const term = await created(admin, '/api/v1/academic-terms', {
      startYear: 2026,
      semester: 'GANJIL',
      startDate: '2026-09-01',
      endDate: '2027-01-31',
    })
    expect((await admin.do('POST', `/api/v1/academic-terms/${term.body.id}/activate`)).status).toBe(
      200,
    )

    const viewer = await createRole(admin, 'VIEWER_PERIODE', 'Lihat Periode', [
      'academic_term:read',
    ])
    await createUser(admin, 'staf.baa', 'Staf BAA', '', 'Sementara123', [viewer.id])
    const staf = await e.loginFresh('staf.baa', 'Sementara123', 'PeriodeAkademik2026')
    expect((await staf.do('GET', '/api/v1/academic-terms')).status).toBe(200)
    expect((await staf.do('GET', `/api/v1/academic-terms/${term.body.id}`)).status).toBe(200)
    const post = await staf.do('POST', '/api/v1/academic-terms', {
      startYear: 2026,
      semester: 'GENAP',
      startDate: '2027-02-01',
      endDate: '2027-07-01',
    })
    expect(post.code).toBe('FORBIDDEN')
    expect((await staf.do('POST', `/api/v1/academic-terms/${term.body.id}/activate`)).code).toBe(
      'FORBIDDEN',
    )
    expect((await staf.do('DELETE', `/api/v1/academic-terms/${term.body.id}`)).code).toBe(
      'FORBIDDEN',
    )

    await createUser(admin, 'tanpa.izin', 'Tanpa Izin', '', 'Sementara123')
    const none = await e.loginFresh('tanpa.izin', 'Sementara123', 'TanpaIzin2026')
    expect((await none.do('GET', '/api/v1/academic-terms')).code).toBe('FORBIDDEN')
    const active = await none.do('GET', '/api/v1/academic-terms/active')
    expect([active.status, active.body.code]).toEqual([200, '20261'])
    expect((await e.client().do('GET', '/api/v1/academic-terms/active')).status).toBe(401)
  })
})
