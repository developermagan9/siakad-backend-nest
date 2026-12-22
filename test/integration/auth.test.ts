import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createUser, enabled, resetToken, SUPER_PASS, SUPER_USER, TestEnv, userId } from './harness'

const MIN = 60_000

describe.runIf(enabled)('auth', () => {
  let e: TestEnv

  beforeEach(async () => {
    e = await TestEnv.create()
  })

  afterEach(async () => {
    await e.close()
  })

  it('login dan wajib ganti kata sandi sementara', async () => {
    await e.seedSuperAdmin()
    await e.exec('UPDATE app_user SET must_change_password = 1 WHERE username = ?', [SUPER_USER])
    const c = e.client()
    expect((await c.login(SUPER_USER, 'wrong-pass1')).code).toBe('AUTH_INVALID_CREDENTIALS')
    expect((await c.login('nobody', 'wrong-pass1')).code).toBe('AUTH_INVALID_CREDENTIALS')

    const user = await c.mustLogin('SuperAdmin', SUPER_PASS)
    expect(user.mustChangePassword).toBe(true)
    expect(user.permissions).toHaveLength(await e.permissionCount())
    expect(c.refreshCookie()).not.toBe('')

    expect((await c.do('GET', '/api/v1/me')).status).toBe(200)
    for (const path of ['/api/v1/users', '/api/v1/me/sessions']) {
      const blocked = await c.do('GET', path)
      expect([blocked.status, blocked.code]).toEqual([403, 'PASSWORD_CHANGE_REQUIRED'])
    }

    let r = await c.do('POST', '/api/v1/me/password', {
      currentPassword: 'nope-123x',
      newPassword: 'NewPass2026',
    })
    expect(r.code).toBe('VALIDATION_ERROR')
    expect(r.fieldErr('currentPassword')).toBeTruthy()
    r = await c.do('POST', '/api/v1/me/password', {
      currentPassword: SUPER_PASS,
      newPassword: 'superadmin99',
    })
    expect(r.fieldErr('newPassword')).toBe('Kata sandi tidak boleh mengandung username.')
    r = await c.do('POST', '/api/v1/me/password', {
      currentPassword: SUPER_PASS,
      newPassword: SUPER_PASS,
    })
    expect(r.fieldErr('newPassword')).toBe(
      'Kata sandi baru harus berbeda dari kata sandi saat ini.',
    )
    r = await c.do('POST', '/api/v1/me/password', {
      currentPassword: SUPER_PASS,
      newPassword: 'NewPass2026',
    })
    expect(r.status).toBe(204)

    expect((await c.do('GET', '/api/v1/me')).body.mustChangePassword).toBe(false)
    expect((await c.do('GET', '/api/v1/me/sessions')).status).toBe(200)
    expect(
      await e.count("SELECT COUNT(*) FROM audit_log WHERE action = 'AUTH_PASSWORD_CHANGED'"),
    ).toBe(1)
  })

  it('akun terkunci setelah 5 kali gagal, terbuka setelah 15 menit atau oleh admin', async () => {
    await e.seedSuperAdmin()
    const admin = e.client()
    await admin.mustLogin(SUPER_USER, SUPER_PASS)
    await createUser(admin, 'budi', 'Budi Santoso', 'budi@siakad.test', 'Rahasia123')
    await e.exec("UPDATE app_user SET must_change_password = 0 WHERE username = 'budi'")

    const c = e.client()
    for (let i = 1; i <= 4; i++)
      expect((await c.login('budi', 'salah-123x')).code).toBe('AUTH_INVALID_CREDENTIALS')
    const r = await c.login('budi', 'salah-123x')
    expect([r.status, r.code]).toEqual([403, 'AUTH_ACCOUNT_LOCKED'])
    expect(r.body.detail).toContain('15 menit')
    expect((await c.login('budi', 'Rahasia123')).code).toBe('AUTH_ACCOUNT_LOCKED')
    expect((await admin.do('GET', '/api/v1/users?status=LOCKED')).body.items).toHaveLength(1)

    e.clock.advance(16 * MIN)
    await c.mustLogin('budi', 'Rahasia123')

    for (let i = 1; i <= 5; i++) await c.login('budi', 'salah-123x')
    expect((await c.login('budi', 'Rahasia123')).code).toBe('AUTH_ACCOUNT_LOCKED')
    const u = await admin.do('POST', `/api/v1/users/${await userId(admin, 'budi')}/unlock`)
    expect(u.status).toBe(200)
    expect(u.body.locked).toBe(false)
    await c.mustLogin('budi', 'Rahasia123')
  })

  it('rate limit login per IP', async () => {
    const c = e.client()
    for (let i = 0; i < 10; i++) expect((await c.login('ghost', 'salah-123x')).status).toBe(401)
    const r = await c.login('ghost', 'salah-123x')
    expect([r.status, r.code]).toEqual([429, 'AUTH_RATE_LIMITED'])
  })

  it('rotasi refresh token, stale, dan reuse', async () => {
    await e.seedSuperAdmin()
    const c = e.client()
    await c.mustLogin(SUPER_USER, SUPER_PASS)
    const tokenA = c.refreshCookie()
    expect((await c.refresh()).status).toBe(200)
    const tokenB = c.refreshCookie()
    expect(tokenB).not.toBe('')
    expect(tokenB).not.toBe(tokenA)

    const stale = await c.refreshWith(tokenA)
    expect([stale.status, stale.code]).toEqual([409, 'AUTH_REFRESH_STALE'])
    expect(stale.cookies.some((ck) => ck.startsWith('siakad_refresh_token='))).toBe(false)
    expect((await c.refresh()).status).toBe(200)
    expect((await c.do('GET', '/api/v1/me')).status).toBe(200)

    e.clock.advance(11_000)
    expect((await c.refreshWith(tokenA)).code).toBe('AUTH_REFRESH_REUSED')
    expect((await c.refresh()).code).toBe('AUTH_SESSION_REVOKED')
    expect((await c.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')
    expect(
      await e.count("SELECT COUNT(*) FROM user_session WHERE revoke_reason = 'REUSE_DETECTED'"),
    ).toBe(1)
  })

  it('sesi berakhir setelah masa refresh token', async () => {
    await e.seedSuperAdmin()
    const c = e.client()
    await c.mustLogin(SUPER_USER, SUPER_PASS)
    e.clock.advance(8 * 24 * 60 * MIN)
    expect((await c.refresh()).code).toBe('AUTH_SESSION_EXPIRED')
  })

  it('token wajib ada dan diverifikasi', async () => {
    await e.seedSuperAdmin()
    const c = e.client()
    expect((await c.do('GET', '/api/v1/me')).code).toBe('UNAUTHORIZED')
    c.token = 'not-a-jwt'
    expect((await c.do('GET', '/api/v1/me')).code).toBe('TOKEN_INVALID')
    expect((await c.refresh()).code).toBe('AUTH_REFRESH_MISSING')
    expect((await c.refreshWith('forged-token')).code).toBe('AUTH_REFRESH_INVALID')
  })

  it('logout mencabut sesi', async () => {
    await e.seedSuperAdmin()
    const c = e.client()
    await c.mustLogin(SUPER_USER, SUPER_PASS)
    expect((await c.do('POST', '/api/v1/auth/logout')).status).toBe(204)
    expect((await c.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')
    expect((await c.refresh()).code).toBe('AUTH_REFRESH_MISSING')
    expect((await c.do('POST', '/api/v1/auth/logout')).status).toBe(204)
  })

  it('kelola sesi sendiri', async () => {
    await e.seedSuperAdmin()
    const [laptop, phone, tablet] = [e.client(), e.client(), e.client()]
    for (const c of [laptop, phone, tablet]) await c.mustLogin(SUPER_USER, SUPER_PASS)

    const r = await laptop.do('GET', '/api/v1/me/sessions')
    expect(r.body).toHaveLength(3)
    expect(r.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1)
    expect(r.body[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/)
    const other = r.body.find((s: { current: boolean }) => !s.current).id

    expect((await laptop.do('DELETE', `/api/v1/me/sessions/${other}`)).status).toBe(204)
    expect((await laptop.do('DELETE', `/api/v1/me/sessions/${other}`)).code).toBe(
      'SESSION_NOT_FOUND',
    )
    expect((await laptop.do('DELETE', '/api/v1/me/sessions/bukan-uuid')).code).toBe(
      'SESSION_NOT_FOUND',
    )

    const rv = await laptop.do('POST', '/api/v1/me/sessions/revoke-others')
    expect(rv.body).toEqual({ revoked: 1 })
    expect((await phone.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')
    expect((await tablet.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')
    expect((await laptop.do('GET', '/api/v1/me')).status).toBe(200)
  })

  it('ganti kata sandi mengakhiri sesi lain', async () => {
    await e.seedSuperAdmin()
    const [a, b] = [e.client(), e.client()]
    await a.mustLogin(SUPER_USER, SUPER_PASS)
    await b.mustLogin(SUPER_USER, SUPER_PASS)
    expect(
      (
        await a.do('POST', '/api/v1/me/password', {
          currentPassword: SUPER_PASS,
          newPassword: 'Ganti2026',
        })
      ).status,
    ).toBe(204)
    expect((await a.do('GET', '/api/v1/me')).status).toBe(200)
    expect((await b.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')
    expect((await b.login(SUPER_USER, SUPER_PASS)).code).toBe('AUTH_INVALID_CREDENTIALS')
    await b.mustLogin(SUPER_USER, 'Ganti2026')
  })

  it('lupa dan reset kata sandi', async () => {
    await e.seedSuperAdmin()
    const old = e.client()
    await old.mustLogin(SUPER_USER, SUPER_PASS)
    const anon = e.client()
    const r = await anon.do('POST', '/api/v1/auth/password/forgot', {
      identity: 'superadmin@siakad.test',
    })
    expect(r.status).toBe(202)
    const unknown = await anon.do('POST', '/api/v1/auth/password/forgot', { identity: 'tidak-ada' })
    expect(unknown.status).toBe(202)
    expect(unknown.body.message).toBe(r.body.message)

    await e.waitForMail()
    expect(e.mail.sent.map((m) => m.to)).toEqual(['superadmin@siakad.test'])
    expect(e.mail.sent[0]!.html).toContain('background:#800000')
    const token = resetToken(e.mail.sent[0]!.text)

    const reset = (t: string, p: string) =>
      anon.do('POST', '/api/v1/auth/password/reset', { token: t, newPassword: p })
    expect((await reset('bogus', 'BaruSekali1')).code).toBe('AUTH_RESET_TOKEN_INVALID')
    expect((await reset(token, 'pendek')).fieldErr('newPassword')).toBe(
      'Kata sandi minimal 8 karakter.',
    )
    expect((await reset(token, 'BaruSekali1')).status).toBe(200)
    expect((await reset(token, 'BaruSekali2')).code).toBe('AUTH_RESET_TOKEN_INVALID')

    expect((await old.do('GET', '/api/v1/me')).code).toBe('AUTH_SESSION_REVOKED')
    expect((await anon.login(SUPER_USER, SUPER_PASS)).code).toBe('AUTH_INVALID_CREDENTIALS')
    await anon.mustLogin(SUPER_USER, 'BaruSekali1')
  })

  it('token reset kedaluwarsa', async () => {
    await e.seedSuperAdmin()
    const anon = e.client()
    expect(
      (await anon.do('POST', '/api/v1/auth/password/forgot', { identity: SUPER_USER })).status,
    ).toBe(202)
    await e.waitForMail()
    const token = resetToken(e.mail.sent[0]!.text)
    e.clock.advance(31 * MIN)
    const r = await anon.do('POST', '/api/v1/auth/password/reset', {
      token,
      newPassword: 'BaruSekali1',
    })
    expect(r.code).toBe('AUTH_RESET_TOKEN_INVALID')
  })

  it('validasi permintaan', async () => {
    await e.seedSuperAdmin()
    const c = e.client()
    let r = await c.do('POST', '/api/v1/auth/login', { username: 'x', password: 'y', extra: 1 })
    expect(r.code).toBe('VALIDATION_ERROR')
    expect(r.fieldErr('extra')).toBe('Field tidak dikenal.')
    r = await c.do('POST', '/api/v1/auth/login', { username: '', password: '' })
    expect(r.fieldErr('username')).toBe('Wajib diisi.')
    expect(r.fieldErr('password')).toBe('Wajib diisi.')
    await c.mustLogin(SUPER_USER, SUPER_PASS)
    expect((await c.do('GET', '/api/v1/users?sort=password,asc')).code).toBe('VALIDATION_ERROR')
    const big = await c.do('GET', '/api/v1/users?size=1000')
    expect([big.status, big.body.size]).toEqual([200, 100])
    expect((await c.do('GET', '/api/v1/nope')).code).toBe('NOT_FOUND')
  })
})
