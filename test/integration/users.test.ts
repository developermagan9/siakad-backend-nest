import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppError } from '../../src/common/problem'
import type { Principal } from '../../src/common/principal'
import { UsersService } from '../../src/users/users.service'
import { createRole, createUser, enabled, SUPER_PASS, SUPER_USER, TestEnv, userId } from './harness'

describe.runIf(enabled)('users', () => {
  let e: TestEnv

  beforeEach(async () => {
    e = await TestEnv.create()
    await e.seedSuperAdmin()
  })

  afterEach(async () => {
    await e.close()
  })

  it('CRUD dan validasi pengguna', async () => {
    const admin = e.client()
    await admin.mustLogin(SUPER_USER, SUPER_PASS)
    const op = await createRole(admin, 'OPERATOR', 'Operator', ['user:read', 'user:write'])
    const created = await createUser(
      admin,
      '235314001',
      'Ani Wijaya',
      'ani@siakad.test',
      'Sementara1',
      [op.id],
    )
    expect(created).toMatchObject({ mustChangePassword: true, status: 'ACTIVE' })
    expect(created.roles).toHaveLength(1)

    const dup = await admin.do('POST', '/api/v1/users', {
      username: '235314001',
      fullName: 'X',
      password: 'Sementara1',
      roleIds: [],
    })
    expect([dup.status, dup.code]).toEqual([409, 'USER_USERNAME_TAKEN'])
    expect(dup.fieldErr('username')).toBe('Username sudah dipakai.')
    const dupEmail = await admin.do('POST', '/api/v1/users', {
      username: 'lain',
      fullName: 'X',
      email: 'ANI@siakad.test',
      password: 'Sementara1',
      roleIds: [],
    })
    expect([dupEmail.status, dupEmail.code]).toEqual([409, 'USER_EMAIL_TAKEN'])
    const bad = await admin.do('POST', '/api/v1/users', {
      username: 'a b',
      fullName: '',
      email: 'bukan-email',
      password: 'x',
      roleIds: ['zzz'],
    })
    expect(bad.code).toBe('VALIDATION_ERROR')
    for (const f of ['username', 'fullName', 'email', 'roleIds[0]'])
      expect(bad.fieldErr(f), f).toBeTruthy()
    const weak = await admin.do('POST', '/api/v1/users', {
      username: 'lemah',
      fullName: 'X',
      password: 'lemah123',
      roleIds: [],
    })
    expect(weak.fieldErr('password')).toBe('Kata sandi tidak boleh mengandung username.')
    const unknownRole = await admin.do('POST', '/api/v1/users', {
      username: 'rolex',
      fullName: 'X',
      password: 'Sementara1',
      roleIds: ['01938a70-0000-7000-8100-0000000000ff'],
    })
    expect(unknownRole.fieldErr('roleIds')).toBe('Satu atau lebih peran tidak ditemukan.')

    await createUser(admin, 'budi', 'Budi Santoso', '', 'Sementara1')
    await createUser(admin, 'citra', 'Citra Lestari', 'citra@siakad.test', 'Sementara1')

    const all = await admin.do('GET', '/api/v1/users?sort=username,asc&size=2')
    expect(all.body).toMatchObject({ totalItems: 4, totalPages: 2 })
    expect(all.body.items[0].username).toBe('235314001')
    expect((await admin.do('GET', '/api/v1/users?q=lestari')).body.totalItems).toBe(1)
    expect((await admin.do('GET', `/api/v1/users?roleId=${op.id}`)).body.totalItems).toBe(1)
    expect((await admin.do('GET', '/api/v1/users?q=%25')).body.totalItems).toBe(0)

    const id = created.id
    const version = (await admin.do('GET', `/api/v1/users/${id}`)).body.version
    const upd = await admin.do('PATCH', `/api/v1/users/${id}`, {
      username: '235314001',
      fullName: 'Ani W.',
      email: null,
      version,
    })
    expect(upd.status).toBe(200)
    expect(upd.body).toMatchObject({ fullName: 'Ani W.', email: null })
    const stale = await admin.do('PATCH', `/api/v1/users/${id}`, {
      username: '235314001',
      fullName: 'Lagi',
      version,
    })
    expect([stale.status, stale.code]).toEqual([409, 'VERSION_CONFLICT'])
    expect((await admin.do('GET', '/api/v1/users/00000000-0000-0000-0000-000000000000')).code).toBe(
      'USER_NOT_FOUND',
    )
    expect((await admin.do('GET', '/api/v1/users/not-a-uuid')).code).toBe('USER_NOT_FOUND')

    expect(
      await e.count(
        "SELECT COUNT(*) FROM audit_log WHERE action IN ('USER_CREATED','USER_UPDATED')",
      ),
    ).toBe(4)
  })

  it('status, reset kata sandi, dan sesi pengguna', async () => {
    const admin = e.client()
    await admin.mustLogin(SUPER_USER, SUPER_PASS)
    const { id } = await createUser(admin, 'dewi', 'Dewi', '', 'Sementara1')
    const dewi = await e.loginFresh('dewi', 'Sementara1', 'Mawar2026a')
    const dewi2 = e.client()
    await dewi2.mustLogin('dewi', 'Mawar2026a')

    expect((await admin.do('GET', `/api/v1/users/${id}/sessions`)).body).toHaveLength(2)
    expect((await admin.do('POST', `/api/v1/users/${id}/revoke-sessions`)).body).toEqual({
      revoked: 2,
    })
    expect((await dewi.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')

    await dewi.mustLogin('dewi', 'Mawar2026a')
    const short = await admin.do('POST', `/api/v1/users/${id}/reset-password`, {
      newPassword: 'pendek',
    })
    expect(short.code).toBe('VALIDATION_ERROR')
    expect(
      (await admin.do('POST', `/api/v1/users/${id}/reset-password`, { newPassword: 'Reset2026a' }))
        .status,
    ).toBe(204)
    expect((await dewi.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')
    await e.loginFresh('dewi', 'Reset2026a', 'Mawar2026b')

    await dewi.mustLogin('dewi', 'Mawar2026b')
    const d = await admin.do('PUT', `/api/v1/users/${id}/status`, { status: 'DISABLED' })
    expect([d.status, d.body.status]).toEqual([200, 'DISABLED'])
    expect((await dewi.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')
    expect((await dewi.login('dewi', 'Mawar2026b')).code).toBe('AUTH_ACCOUNT_DISABLED')
    const banned = await admin.do('PUT', `/api/v1/users/${id}/status`, { status: 'BANNED' })
    expect(banned.fieldErr('status')).toBe('Harus salah satu dari: ACTIVE, DISABLED.')
    expect((await admin.do('PUT', `/api/v1/users/${id}/status`, { status: 'ACTIVE' })).status).toBe(
      200,
    )
    await dewi.mustLogin('dewi', 'Mawar2026b')

    const self = await userId(admin, SUPER_USER)
    for (const [method, path, body] of [
      ['PUT', `/api/v1/users/${self}/status`, { status: 'DISABLED' }],
      ['PUT', `/api/v1/users/${self}/roles`, { roleIds: [] }],
      ['POST', `/api/v1/users/${self}/reset-password`, { newPassword: 'Reset2026a' }],
      ['POST', `/api/v1/users/${self}/revoke-sessions`, undefined],
    ] as const) {
      expect((await admin.do(method, path, body)).code, path).toBe('USER_SELF_FORBIDDEN')
    }
  })

  it('admin delegasi tidak bisa menaikkan hak akses', async () => {
    const admin = e.client()
    await admin.mustLogin(SUPER_USER, SUPER_PASS)
    const opRole = await createRole(admin, 'OPERATOR', 'Operator Pengguna', [
      'user:read',
      'user:write',
    ])
    const viewer = await createRole(admin, 'VIEWER', 'Peninjau Peran', ['role:read'])
    await createUser(admin, 'operator1', 'Operator Satu', '', 'Sementara1', [opRole.id])
    const op = await e.loginFresh('operator1', 'Sementara1', 'Operator2026')

    expect((await op.do('GET', '/api/v1/users')).status).toBe(200)
    expect((await op.do('GET', '/api/v1/roles')).code).toBe('FORBIDDEN')
    expect((await op.do('GET', '/api/v1/permissions')).code).toBe('FORBIDDEN')

    const plain = await createUser(op, 'plain1', 'Pengguna Biasa', '', 'Sementara1', [opRole.id])
    let r = await op.do('POST', '/api/v1/users', {
      username: 'evil',
      fullName: 'Evil',
      password: 'Sementara1',
      roleIds: [await e.roleId('SUPER_ADMIN')],
    })
    expect([r.status, r.code]).toEqual([403, 'ROLE_ASSIGN_FORBIDDEN'])
    r = await op.do('PUT', `/api/v1/users/${plain.id}/roles`, { roleIds: [viewer.id] })
    expect(r.code).toBe('ROLE_ASSIGN_FORBIDDEN')
    const opId = await userId(op, 'operator1')
    expect((await op.do('PUT', `/api/v1/users/${opId}/roles`, { roleIds: [] })).code).toBe(
      'USER_SELF_FORBIDDEN',
    )
    const superId = await userId(op, SUPER_USER)
    const superDetail = await op.do('GET', `/api/v1/users/${superId}`)
    const protectedCalls = [
      op.do('PATCH', `/api/v1/users/${superId}`, {
        username: SUPER_USER,
        fullName: 'Hacked',
        version: superDetail.body.version,
      }),
      op.do('PUT', `/api/v1/users/${superId}/status`, { status: 'DISABLED' }),
      op.do('POST', `/api/v1/users/${superId}/reset-password`, { newPassword: 'Reset2026a' }),
    ]
    for (const res of await Promise.all(protectedCalls))
      expect(res.code).toBe('USER_SUPER_ADMIN_PROTECTED')

    const changed = await admin.do('PATCH', `/api/v1/roles/${opRole.id}`, {
      name: 'Operator Pengguna',
      permissions: ['user:read'],
      version: opRole.version,
    })
    expect(changed.status).toBe(200)
    const late = await op.do('POST', '/api/v1/users', {
      username: 'late',
      fullName: 'Late',
      password: 'Sementara1',
      roleIds: [],
    })
    expect(late.code).toBe('FORBIDDEN')
    expect((await op.do('GET', '/api/v1/users')).status).toBe(200)
  })

  it('Super Admin aktif terakhir dilindungi', async () => {
    const admin = e.client()
    await admin.mustLogin(SUPER_USER, SUPER_PASS)
    const second = await createUser(admin, 'kepala', 'Kepala BAA', '', 'Sementara1', [
      await e.roleId('SUPER_ADMIN'),
    ])
    expect(
      (await admin.do('PUT', `/api/v1/users/${second.id}/roles`, { roleIds: [] })).status,
    ).toBe(200)

    const ghost = { userId: '01938a70-0000-7000-8000-0000000000aa', superAdmin: true } as Principal
    const superId = await userId(admin, SUPER_USER)
    const users = e.app.get(UsersService)
    const codeOf = (p: Promise<unknown>) =>
      p.then(
        () => '',
        (err: AppError) => err.code,
      )
    expect(await codeOf(users.setStatus(ghost, superId, { status: 'DISABLED' }))).toBe(
      'LAST_SUPER_ADMIN',
    )
    expect(await codeOf(users.setRoles(ghost, superId, { roleIds: [] }))).toBe('LAST_SUPER_ADMIN')
  })
})
