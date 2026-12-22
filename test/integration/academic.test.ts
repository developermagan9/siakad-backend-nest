import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createRole,
  createUser,
  enabled,
  resetToken,
  SUPER_PASS,
  SUPER_USER,
  TestEnv,
  type Client,
} from './harness'

async function seedProgram(admin: Client) {
  const f = await admin.do('POST', '/api/v1/faculties', {
    code: 'FST',
    name: 'Fakultas Sains dan Teknologi',
  })
  expect(f.status).toBe(201)
  const sp = await admin.do('POST', '/api/v1/study-programs', {
    facultyId: f.body.id,
    code: 'TI',
    name: 'Informatika',
    level: 'S1',
  })
  expect(sp.status).toBe(201)
  return { facultyId: f.body.id as string, programId: sp.body.id as string }
}

async function createStudent(admin: Client, body: Record<string, unknown>) {
  const r = await admin.do('POST', '/api/v1/students', body)
  if (r.status !== 201) throw new Error(`create student: ${r.status} ${r.text}`)
  return r
}

describe.runIf(enabled)('academic', () => {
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

  it('kelola fakultas dan program studi', async () => {
    const { facultyId, programId } = await seedProgram(admin)
    expect((await admin.do('POST', '/api/v1/faculties', { code: 'FST', name: 'Lagi' })).code).toBe(
      'CODE_TAKEN',
    )
    const bad = await admin.do('POST', '/api/v1/study-programs', {
      facultyId,
      code: 'x y',
      name: '',
      level: 'S9',
    })
    for (const f of ['code', 'name', 'level']) expect(bad.fieldErr(f), f).toBeTruthy()

    const list = await admin.do('GET', '/api/v1/faculties')
    const fac = list.body[0]
    expect(fac.studyPrograms).toHaveLength(1)

    const upd = await admin.do('PATCH', `/api/v1/faculties/${facultyId}`, {
      code: 'FST',
      name: 'FST Baru',
      version: fac.version,
    })
    expect(upd.status).toBe(200)
    const stale = await admin.do('PATCH', `/api/v1/faculties/${facultyId}`, {
      code: 'FST',
      name: 'X',
      version: fac.version,
    })
    expect(stale.code).toBe('VERSION_CONFLICT')
    expect((await admin.do('DELETE', `/api/v1/faculties/${facultyId}`)).code).toBe('FACULTY_IN_USE')

    await createStudent(admin, {
      nim: '235314001',
      fullName: 'Ani',
      studyProgramId: programId,
      entryYear: 2023,
    })
    expect((await admin.do('DELETE', `/api/v1/study-programs/${programId}`)).code).toBe(
      'STUDY_PROGRAM_IN_USE',
    )

    const other = await admin.do('POST', '/api/v1/study-programs', {
      facultyId,
      code: 'MAT',
      name: 'Matematika',
      level: 'S1',
    })
    expect(other.status).toBe(201)
    expect((await admin.do('DELETE', `/api/v1/study-programs/${other.body.id}`)).status).toBe(204)
    expect(
      await e.count("SELECT COUNT(*) FROM audit_log WHERE entity IN ('faculty','study_program')"),
    ).toBeGreaterThanOrEqual(5)
  })

  it('kelola dosen', async () => {
    const { programId } = await seedProgram(admin)
    const l = await admin.do('POST', '/api/v1/lecturers', {
      nidn: '0512037801',
      fullName: 'Dr. Maria Sari',
      email: 'maria@usd.test',
      studyProgramId: programId,
    })
    expect(l.status).toBe(201)
    expect(l.body).toMatchObject({ status: 'ACTIVE', adviseeCount: 0 })
    expect(
      (await admin.do('POST', '/api/v1/lecturers', { nidn: '0512037801', fullName: 'X' })).code,
    ).toBe('LECTURER_NIDN_TAKEN')
    expect(
      (await admin.do('POST', '/api/v1/lecturers', { nidn: '05-12', fullName: 'X' })).fieldErr(
        'nidn',
      ),
    ).toBe('Hanya boleh angka.')

    await createStudent(admin, {
      nim: '235314001',
      fullName: 'Ani',
      studyProgramId: programId,
      entryYear: 2023,
      advisorId: l.body.id,
    })
    const got = await admin.do('GET', `/api/v1/lecturers/${l.body.id}`)
    expect(got.body.adviseeCount).toBe(1)
    const upd = await admin.do('PATCH', `/api/v1/lecturers/${l.body.id}`, {
      nidn: '0512037801',
      fullName: 'Dr. Maria Sari, M.Kom.',
      email: null,
      studyProgramId: programId,
      status: 'INACTIVE',
      version: got.body.version,
    })
    expect(upd.status).toBe(200)
    expect(upd.body).toMatchObject({ status: 'INACTIVE', email: null })
    expect(
      (await admin.do('GET', '/api/v1/lecturers?status=INACTIVE&q=maria')).body.totalItems,
    ).toBe(1)
  })

  it('akun mahasiswa diaktifkan lewat email', async () => {
    const { programId } = await seedProgram(admin)
    const r = await createStudent(admin, {
      nim: '235314001',
      fullName: 'Ani Wijaya',
      email: 'ani@student.usd.test',
      studyProgramId: programId,
      entryYear: 2023,
      gender: 'P',
      birthPlace: 'Yogyakarta',
      birthDate: '2005-08-17',
      phone: '08123',
    })
    expect(r.body.activation).toEqual({
      method: 'EMAIL',
      email: 'ani@student.usd.test',
      temporaryPassword: null,
    })
    const student = r.body.student
    expect(student.birthDate).toBe('2005-08-17')
    expect(student.account).toBeTruthy()

    await e.waitForMail()
    expect(e.mail.sent).toHaveLength(1)
    expect(e.mail.sent[0]!.to).toBe('ani@student.usd.test')
    expect(e.mail.sent[0]!.text).toContain('235314001')
    const token = resetToken(e.mail.sent[0]!.text)

    const ani = e.client()
    expect(
      (await ani.do('POST', '/api/v1/auth/password/reset', { token, newPassword: 'Mawar2026a' }))
        .status,
    ).toBe(200)
    const user = await ani.mustLogin('235314001', 'Mawar2026a')
    expect(user).toMatchObject({
      mustChangePassword: false,
      studentId: student.id,
      permissions: ['student:read_own'],
    })

    const mine = await ani.do('GET', '/api/v1/me/student')
    expect(mine.status).toBe(200)
    expect(mine.body.nim).toBe('235314001')
    expect('account' in mine.body).toBe(false)
    for (const path of ['/api/v1/students', `/api/v1/students/${student.id}`, '/api/v1/users']) {
      expect((await ani.do('GET', path)).code, path).toBe('FORBIDDEN')
    }
    expect((await admin.do('GET', '/api/v1/me/student')).code).toBe('STUDENT_PROFILE_NOT_FOUND')
  })

  it('akun mahasiswa dengan kata sandi sementara', async () => {
    const { programId } = await seedProgram(admin)
    const r = await createStudent(admin, {
      nim: '235314002',
      fullName: 'Budi Santoso',
      studyProgramId: programId,
      entryYear: 2023,
    })
    const temp = r.body.activation.temporaryPassword as string
    expect(r.body.activation.method).toBe('TEMPORARY_PASSWORD')
    expect(temp).toHaveLength(12)
    expect(e.mail.sent).toHaveLength(0)

    const budi = e.client()
    expect((await budi.mustLogin('235314002', temp)).mustChangePassword).toBe(true)
    expect((await budi.do('GET', '/api/v1/me/student')).code).toBe('PASSWORD_CHANGE_REQUIRED')
    expect(
      (
        await budi.do('POST', '/api/v1/me/password', {
          currentPassword: temp,
          newPassword: 'Melati2026b',
        })
      ).status,
    ).toBe(204)
    expect((await budi.do('GET', '/api/v1/me/student')).status).toBe(200)

    const again = await admin.do('POST', `/api/v1/students/${r.body.student.id}/activation`)
    expect(again.status).toBe(200)
    expect(again.body.method).toBe('TEMPORARY_PASSWORD')
    expect(again.body.temporaryPassword).not.toBe(temp)
    expect((await budi.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')
    expect((await budi.login('235314002', 'Melati2026b')).code).toBe('AUTH_INVALID_CREDENTIALS')
  })

  it('validasi, ubah, dan konflik mahasiswa', async () => {
    const { programId } = await seedProgram(admin)
    const r = await createStudent(admin, {
      nim: '235314003',
      fullName: 'Citra',
      email: 'citra@student.usd.test',
      studyProgramId: programId,
      entryYear: 2024,
    })
    const student = r.body.student
    const base = { fullName: 'X', studyProgramId: programId, entryYear: 2024 }

    const dup = await admin.do('POST', '/api/v1/students', { ...base, nim: '235314003' })
    expect(dup.code).toBe('STUDENT_NIM_TAKEN')
    expect(dup.fieldErr('nim')).toBe('NIM sudah terdaftar.')
    expect((await admin.do('POST', '/api/v1/students', { ...base, nim: SUPER_USER })).code).toBe(
      'STUDENT_NIM_TAKEN',
    )
    const email = await admin.do('POST', '/api/v1/students', {
      ...base,
      nim: '235314999',
      email: 'CITRA@student.usd.test',
    })
    expect(email.code).toBe('USER_EMAIL_TAKEN')
    const bad = await admin.do('POST', '/api/v1/students', {
      nim: '2a-b',
      fullName: '',
      studyProgramId: '00000000-0000-0000-0000-000000000000',
      entryYear: 1900,
      gender: 'X',
      birthDate: '17-08-2005',
    })
    for (const f of ['nim', 'fullName', 'entryYear', 'gender', 'birthDate'])
      expect(bad.fieldErr(f), f).toBeTruthy()
    const unknown = await admin.do('POST', '/api/v1/students', {
      ...base,
      nim: '235314998',
      studyProgramId: '00000000-0000-0000-0000-000000000000',
    })
    expect(unknown.fieldErr('studyProgramId')).toBe('Program studi tidak ditemukan.')

    const upd = await admin.do('PATCH', `/api/v1/students/${student.id}`, {
      fullName: 'Citra Lestari',
      email: 'citra.lestari@student.usd.test',
      studyProgramId: programId,
      entryYear: 2024,
      status: 'LEAVE',
      version: student.version,
    })
    expect(upd.status).toBe(200)
    expect(upd.body).toMatchObject({ status: 'LEAVE', fullName: 'Citra Lestari' })
    const account = await admin.do('GET', `/api/v1/users/${student.userId}`)
    expect(account.body).toMatchObject({
      fullName: 'Citra Lestari',
      email: 'citra.lestari@student.usd.test',
    })
    const stale = await admin.do('PATCH', `/api/v1/students/${student.id}`, {
      fullName: 'Lagi',
      studyProgramId: programId,
      entryYear: 2024,
      status: 'ACTIVE',
      version: student.version,
    })
    expect(stale.code).toBe('VERSION_CONFLICT')

    expect(
      (await admin.do('GET', '/api/v1/students?status=LEAVE&entryYear=2024&q=lestari')).body
        .totalItems,
    ).toBe(1)
    expect((await admin.do('GET', '/api/v1/students?entryYear=abc')).code).toBe('VALIDATION_ERROR')
  })

  it('izin swalayan dan peran bawaan', async () => {
    const { programId } = await seedProgram(admin)
    const staff = await createRole(admin, 'ADMIN_AKADEMIK', 'Admin Akademik', [
      'user:read',
      'user:write',
      'role:read',
      'role:write',
      'student:read',
      'student:write',
      'faculty:read',
    ])
    await createUser(admin, 'baa1', 'Staf BAA', '', 'Sementara1', [staff.id])
    const baa = await e.loginFresh('baa1', 'Sementara1', 'Stafbaa2026')
    const dedi = await baa.do('POST', '/api/v1/students', {
      nim: '235314010',
      fullName: 'Dedi',
      studyProgramId: programId,
      entryYear: 2023,
    })
    expect(dedi.status).toBe(201)
    const asisten = await baa.do('POST', '/api/v1/roles', {
      code: 'ASISTEN',
      name: 'Asisten',
      permissions: ['student:read_own'],
    })
    expect(asisten.status).toBe(201)
    const plain = await createUser(admin, 'tamu1', 'Tamu', '', 'Sementara1')
    const assign = await baa.do('PUT', `/api/v1/users/${plain.id}/roles`, {
      roleIds: [await e.roleId('MAHASISWA')],
    })
    expect(assign.status).toBe(200)
    const denied = await baa.do('POST', '/api/v1/roles', {
      code: 'X1',
      name: 'X',
      permissions: ['lecturer:write'],
    })
    expect(denied.code).toBe('PERMISSION_GRANT_FORBIDDEN')

    const roles = (await admin.do('GET', '/api/v1/roles')).body as Record<string, any>[]
    const mhs = roles.find((r) => r.code === 'MAHASISWA')!
    const sup = roles.find((r) => r.code === 'SUPER_ADMIN')!
    expect((await admin.do('DELETE', `/api/v1/roles/${mhs.id}`)).code).toBe('ROLE_BUILTIN')
    const superEdit = await admin.do('PATCH', `/api/v1/roles/${sup.id}`, {
      name: 'X',
      permissions: [],
      version: sup.version,
    })
    expect(superEdit.code).toBe('ROLE_BUILTIN')

    const eka = await admin.do('POST', '/api/v1/students', {
      nim: '235314011',
      fullName: 'Eka',
      studyProgramId: programId,
      entryYear: 2023,
    })
    const temp = eka.body.activation.temporaryPassword
    const student = e.client()
    await student.mustLogin('235314011', temp)
    expect(
      (
        await student.do('POST', '/api/v1/me/password', {
          currentPassword: temp,
          newPassword: 'Kenanga2026',
        })
      ).status,
    ).toBe(204)
    expect((await student.do('GET', '/api/v1/me/student')).status).toBe(200)

    const strip = await admin.do('PATCH', `/api/v1/roles/${mhs.id}`, {
      name: 'Mahasiswa',
      permissions: [],
      version: mhs.version,
    })
    expect(strip.status).toBe(200)
    expect((await student.do('GET', '/api/v1/me/student')).code).toBe('FORBIDDEN')
  })

  it('akun login dosen', async () => {
    const l = await admin.do('POST', '/api/v1/lecturers', {
      nidn: '0512037801',
      fullName: 'Dr. Maria Sari',
    })
    expect(l.status).toBe(201)
    expect(l.body.userId).toBeNull()
    const id = l.body.id

    const r = await admin.do('POST', `/api/v1/lecturers/${id}/account`, { username: '0512037801' })
    expect(r.status).toBe(201)
    const temp = r.body.activation.temporaryPassword
    expect(r.body.activation.method).toBe('TEMPORARY_PASSWORD')
    expect(temp).toBeTruthy()
    expect(r.body.lecturer.userId).toBeTruthy()
    expect(
      (await admin.do('POST', `/api/v1/lecturers/${id}/account`, { username: 'maria' })).code,
    ).toBe('LECTURER_ACCOUNT_EXISTS')

    const maria = e.client()
    const user = await maria.mustLogin('0512037801', temp)
    expect(user.mustChangePassword).toBe(true)
    expect(user.roles.map((x: { code: string }) => x.code)).toEqual(['DOSEN'])

    const upd = await admin.do('PATCH', `/api/v1/lecturers/${id}`, {
      nidn: '0512037801',
      fullName: 'Dr. Maria Sari, M.Kom.',
      email: 'maria@usd.test',
      status: 'ACTIVE',
      version: r.body.lecturer.version,
    })
    expect(upd.status).toBe(200)
    expect(
      await e.count(
        "SELECT COUNT(*) FROM app_user WHERE username = '0512037801' AND full_name = 'Dr. Maria Sari, M.Kom.' AND email = 'maria@usd.test'",
      ),
    ).toBe(1)

    const other = await admin.do('POST', '/api/v1/lecturers', {
      fullName: 'Andi',
      email: 'andi@usd.test',
    })
    const taken = await admin.do('POST', `/api/v1/lecturers/${other.body.id}/account`, {
      username: '0512037801',
    })
    expect(taken.code).toBe('USER_USERNAME_TAKEN')
    expect(taken.fieldErr('username')).toBe('Username sudah dipakai.')
    const byEmail = await admin.do('POST', `/api/v1/lecturers/${other.body.id}/account`, {
      username: 'andi',
    })
    expect(byEmail.status).toBe(201)
    expect(byEmail.body.activation.method).toBe('EMAIL')
    await e.waitForMail()
    expect(e.mail.sent).toHaveLength(1)

    const viewer = await createRole(admin, 'LIHAT_DOSEN', 'Lihat Dosen', ['lecturer:read'])
    await createUser(admin, 'staf.dosen', 'Staf', '', 'Sementara123', [viewer.id])
    const staf = await e.loginFresh('staf.dosen', 'Sementara123', 'StafDosen2026')
    expect(
      (await staf.do('POST', `/api/v1/lecturers/${id}/account`, { username: 'x123' })).code,
    ).toBe('FORBIDDEN')
    expect(
      (await admin.do('POST', '/api/v1/lecturers/bukan-uuid/account', { username: 'x123' })).code,
    ).toBe('LECTURER_NOT_FOUND')
  })
})
