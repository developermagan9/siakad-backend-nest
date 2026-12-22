import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRole, createUser, enabled, SUPER_PASS, SUPER_USER, TestEnv } from './harness'

describe.runIf(enabled)('roles', () => {
  let e: TestEnv

  beforeEach(async () => {
    e = await TestEnv.create()
    await e.seedSuperAdmin()
  })

  afterEach(async () => {
    await e.close()
  })

  it('kelola peran', async () => {
    const admin = e.client()
    await admin.mustLogin(SUPER_USER, SUPER_PASS)
    expect((await admin.do('GET', '/api/v1/permissions')).body).toHaveLength(
      await e.permissionCount(),
    )

    const list = (await admin.do('GET', '/api/v1/roles')).body as { code: string }[]
    expect(list.map((r) => r.code).sort()).toEqual(['DOSEN', 'MAHASISWA', 'SUPER_ADMIN'])
    const sup = list.find((r) => r.code === 'SUPER_ADMIN') as Record<string, any>
    expect(sup).toMatchObject({ builtin: true, userCount: 1 })

    const bad = await admin.do('POST', '/api/v1/roles', {
      code: 'admin prodi',
      name: '',
      permissions: [],
    })
    expect(bad.fieldErr('code')).toBeTruthy()
    expect(bad.fieldErr('name')).toBe('Wajib diisi.')
    const unknown = await admin.do('POST', '/api/v1/roles', {
      code: 'X1',
      name: 'X',
      permissions: ['grade:write'],
    })
    expect(unknown.fieldErr('permissions')).toBe('Izin "grade:write" tidak dikenal.')

    const role = await createRole(admin, 'ADMIN_PRODI', 'Admin Prodi', ['user:read', 'user:read'])
    expect(role).toMatchObject({ permissions: ['user:read'], builtin: false })
    const dup = await admin.do('POST', '/api/v1/roles', {
      code: 'ADMIN_PRODI',
      name: 'Lagi',
      permissions: [],
    })
    expect([dup.status, dup.code]).toEqual([409, 'ROLE_CODE_TAKEN'])

    const upd = await admin.do('PATCH', `/api/v1/roles/${role.id}`, {
      name: 'Admin Program Studi',
      description: 'Kelola pengguna prodi',
      permissions: ['user:read', 'user:write'],
      version: role.version,
    })
    expect(upd.status).toBe(200)
    expect(upd.body).toMatchObject({
      name: 'Admin Program Studi',
      permissions: ['user:read', 'user:write'],
    })
    const stale = await admin.do('PATCH', `/api/v1/roles/${role.id}`, {
      name: 'X',
      permissions: [],
      version: role.version,
    })
    expect(stale.code).toBe('VERSION_CONFLICT')

    const superEdit = await admin.do('PATCH', `/api/v1/roles/${sup.id}`, {
      name: 'X',
      permissions: [],
      version: sup.version,
    })
    expect(superEdit.code).toBe('ROLE_BUILTIN')
    expect((await admin.do('DELETE', `/api/v1/roles/${sup.id}`)).code).toBe('ROLE_BUILTIN')

    const user = await createUser(admin, 'prodi1', 'Admin TI', '', 'Sementara1', [role.id])
    expect((await admin.do('DELETE', `/api/v1/roles/${role.id}`)).code).toBe('ROLE_IN_USE')
    expect((await admin.do('PUT', `/api/v1/users/${user.id}/roles`, { roleIds: [] })).status).toBe(
      200,
    )
    expect((await admin.do('DELETE', `/api/v1/roles/${role.id}`)).status).toBe(204)
    expect((await admin.do('GET', `/api/v1/roles/${role.id}`)).code).toBe('ROLE_NOT_FOUND')
    expect(await e.count("SELECT COUNT(*) FROM audit_log WHERE entity = 'role'")).toBe(3)
  })

  it('pengelola peran tidak bisa memberi izin yang tidak dimilikinya', async () => {
    const admin = e.client()
    await admin.mustLogin(SUPER_USER, SUPER_PASS)
    const manager = await createRole(admin, 'ROLE_MANAGER', 'Pengelola Peran', [
      'role:read',
      'role:write',
    ])
    await createUser(admin, 'rm1', 'Pengelola', '', 'Sementara1', [manager.id])
    const rm = await e.loginFresh('rm1', 'Sementara1', 'Pengelola2026')

    const sneaky = await rm.do('POST', '/api/v1/roles', {
      code: 'SNEAKY',
      name: 'Sneaky',
      permissions: ['user:write'],
    })
    expect([sneaky.status, sneaky.code]).toEqual([403, 'PERMISSION_GRANT_FORBIDDEN'])
    const ok = await rm.do('POST', '/api/v1/roles', {
      code: 'READER',
      name: 'Pembaca',
      permissions: ['role:read'],
    })
    expect(ok.status).toBe(201)
    expect(ok.text).toContain('"code":"READER"')
    const own = await rm.do('PATCH', `/api/v1/roles/${manager.id}`, {
      name: 'Pengelola Peran',
      permissions: ['role:read', 'role:write', 'user:write'],
      version: manager.version,
    })
    expect(own.code).toBe('PERMISSION_GRANT_FORBIDDEN')
    expect((await rm.do('GET', '/api/v1/users')).code).toBe('FORBIDDEN')
  })
})
