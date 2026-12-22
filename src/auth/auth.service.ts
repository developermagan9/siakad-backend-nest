import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common'
import { AuditService } from '../audit/audit.service'
import { CLOCK, type Clock } from '../common/clock'
import { newId } from '../common/ids'
import { SUPER_ADMIN_ROLE } from '../common/permissions'
import type { Principal } from '../common/principal'
import {
  badRequest,
  conflict,
  fieldInvalid,
  forbidden,
  notFound,
  tooManyRequests,
  unauthorized,
} from '../common/problem'
import { currentRequest, requestContext } from '../common/request-context'
import { jsonTime } from '../common/time'
import { CONFIG, type AppConfig } from '../config/config'
import type { AuthResponseDto, UserInfoDto } from './auth.schemas'
import {
  AuthStorage,
  RefreshTokenRotated,
  ResetTokenAlreadyUsed,
  type Credential,
} from './auth.storage'
import { Mailer, type MailMessage } from './mailer'
import { checkPolicy, generatePassword, hashPassword, verifyPassword } from './password'
import { RATE_LIMITER, type Counter, type Rule } from './rate-limit'
import { hashToken, newOpaqueToken, TokenService, type AccessClaims } from './tokens'

const MINUTE = 60_000
const rule = (name: string, max: number, minutes: number): Rule => ({
  name,
  max,
  windowMs: minutes * MINUTE,
})

const RULES = {
  loginIpIdentity: rule('login-ip-identity', 10, 5),
  loginIp: rule('login-ip', 100, 15),
  forgotIp: rule('forgot-ip', 10, 15),
  forgotIdentity: rule('forgot-identity', 3, 15),
  resetIp: rule('reset-ip', 20, 15),
  changePassword: rule('change-password', 5, 15),
}

export const REVOKE = {
  logout: 'LOGOUT',
  byUser: 'USER_REVOKED',
  byAdmin: 'ADMIN_REVOKED',
  passwordChanged: 'PASSWORD_CHANGED',
  passwordReset: 'PASSWORD_RESET',
  userDisabled: 'USER_DISABLED',
  reuseDetected: 'REUSE_DETECTED',
} as const

export const USER_ACTIVE = 'ACTIVE'
const ENTITY_USER = 'app_user'
const MAX_UA = 255

const FORGOT_MESSAGE =
  'Jika akun ditemukan dan memiliki email terdaftar, tautan untuk mengatur ulang kata sandi telah dikirim. Periksa kotak masuk Anda.'

export interface SessionResult {
  response: AuthResponseDto
  refreshToken: string
  refreshExpiresAt: Date
}

const invalidCredentials = () =>
  unauthorized('AUTH_INVALID_CREDENTIALS', 'Username atau kata sandi salah.')
const sessionRevoked = () =>
  unauthorized('AUTH_SESSION_REVOKED', 'Sesi Anda telah diakhiri. Silakan masuk kembali.')
const sessionExpired = () =>
  unauthorized('AUTH_SESSION_EXPIRED', 'Sesi Anda telah berakhir. Silakan masuk kembali.')
const accountDisabledSession = () =>
  unauthorized('AUTH_ACCOUNT_DISABLED', 'Akun Anda dinonaktifkan. Hubungi administrator.')
export const refreshStale = () =>
  conflict('AUTH_REFRESH_STALE', 'Sesi baru saja diperbarui di tab lain. Coba lagi.')

function accountLocked(until: Date, now: Date) {
  const minutes = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / MINUTE))
  return forbidden(
    'AUTH_ACCOUNT_LOCKED',
    `Akun terkunci sementara karena terlalu banyak percobaan masuk yang gagal. Coba lagi dalam ${minutes} menit atau hubungi administrator.`,
  )
}

const optional = (s: string) => s || null
const truncate = (s: string, n: number) =>
  Buffer.byteLength(s) <= n ? s : Buffer.from(s).subarray(0, n).toString()
const minDate = (a: Date, b: Date) => (a < b ? a : b)
const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&#34;', "'": '&#39;' })[c]!,
  )

export function userInfo(p: Principal): UserInfoDto {
  return {
    id: p.userId,
    username: p.username,
    email: p.email,
    fullName: p.fullName,
    roles: p.roles,
    permissions: p.permissions,
    mustChangePassword: p.mustChangePassword,
    studentId: p.studentId,
  }
}

@Injectable()
export class AuthService implements OnApplicationShutdown {
  private readonly log = new Logger('auth')
  private readonly background = new Set<Promise<void>>()
  private readonly dummyHash = hashPassword('timing-equaliser-not-a-real-password-1')

  constructor(
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RATE_LIMITER) private readonly limiter: Counter,
    private readonly storage: AuthStorage,
    private readonly tokens: TokenService,
    private readonly mailer: Mailer,
    private readonly audit: AuditService,
  ) {}

  get accessTtlSec() {
    return this.cfg.jwt.accessTtlSec
  }

  async login(username: string, password: string): Promise<SessionResult> {
    const now = this.clock.now()
    const identity = username.trim()
    const { clientIp: ip, userAgent } = currentRequest()
    const ipIdentity = `${ip}|${identity.toLowerCase()}`

    if (
      (await this.blocked(RULES.loginIpIdentity, ipIdentity)) ||
      (await this.blocked(RULES.loginIp, ip))
    ) {
      await this.record(null, 'AUTH_LOGIN_RATE_LIMITED', identity)
      throw tooManyRequests(
        'AUTH_RATE_LIMITED',
        'Terlalu banyak percobaan masuk yang gagal. Silakan coba beberapa menit lagi.',
      )
    }

    const cred = await this.storage.findCredentialByIdentity(identity)
    if (!cred) {
      await verifyPassword(password, await this.dummyHash).catch(() => false)
      await this.hitLoginLimits(ip, ipIdentity)
      await this.record(null, 'AUTH_LOGIN_FAILED', identity, { reason: 'user_not_found' })
      throw invalidCredentials()
    }

    if (cred.lockedUntil && now < cred.lockedUntil) {
      await this.record(cred.id, 'AUTH_LOGIN_LOCKED', cred.id)
      throw accountLocked(cred.lockedUntil, now)
    }

    const ok = await verifyPassword(password, cred.passwordHash).catch((err: Error) => {
      this.log.warn(`invalid password hash format (userId ${cred.id}): ${err.message}`)
      return false
    })
    if (!ok) {
      await this.hitLoginLimits(ip, ipIdentity)
      const lockedUntil = await this.storage
        .registerFailedLogin(
          cred.id,
          this.cfg.auth.maxFailedLogins,
          new Date(now.getTime() + this.cfg.auth.lockoutMs),
        )
        .catch((err: Error) => {
          this.log.error(`failed to register failed login (userId ${cred.id}): ${err.message}`)
          return null
        })
      if (lockedUntil) {
        await this.record(cred.id, 'AUTH_ACCOUNT_LOCKED', cred.id, {
          lockedUntil: jsonTime(lockedUntil),
        })
        throw accountLocked(lockedUntil, now)
      }
      await this.record(cred.id, 'AUTH_LOGIN_FAILED', cred.id, { reason: 'wrong_password' })
      throw invalidCredentials()
    }

    if (cred.status !== USER_ACTIVE) {
      await this.record(cred.id, 'AUTH_LOGIN_BLOCKED', cred.id, { status: cred.status })
      throw forbidden('AUTH_ACCOUNT_DISABLED', 'Akun Anda dinonaktifkan. Hubungi administrator.')
    }

    await this.limiter.reset(RULES.loginIpIdentity, ipIdentity).catch(() => undefined)

    const sessionId = newId()
    const refresh = newOpaqueToken()
    const sessionExpires = new Date(now.getTime() + this.cfg.auth.sessionMaxAgeMs)
    const refreshExpires = minDate(
      new Date(now.getTime() + this.cfg.jwt.refreshTtlSec * 1000),
      sessionExpires,
    )

    await this.storage.db.withTx(async () => {
      await this.storage.markLoginSuccess(cred.id, now)
      await this.storage.createSession({
        id: sessionId,
        userId: cred.id,
        ipAddress: optional(ip),
        userAgent: optional(truncate(userAgent, MAX_UA)),
        at: now,
        expiresAt: sessionExpires,
      })
      await this.storage.createRefreshToken({
        id: newId(),
        sessionId,
        tokenHash: refresh.digest,
        expiresAt: refreshExpires,
      })
      await this.recordTx(cred.id, 'AUTH_LOGIN_SUCCESS', cred.id, { sessionId })
    })

    return this.sessionResult(cred.id, sessionId, refresh.raw, refreshExpires)
  }

  async refresh(rawRefresh: string): Promise<SessionResult> {
    const now = this.clock.now()
    if (!rawRefresh.trim()) {
      throw unauthorized('AUTH_REFRESH_MISSING', 'Sesi tidak ditemukan. Silakan masuk kembali.')
    }
    const state = await this.storage.findRefreshToken(hashToken(rawRefresh))
    if (!state)
      throw unauthorized('AUTH_REFRESH_INVALID', 'Sesi tidak valid. Silakan masuk kembali.')
    if (state.sessionRevokedAt) throw sessionRevoked()
    if (state.rotatedAt) {
      if (now.getTime() - state.rotatedAt.getTime() <= this.cfg.auth.refreshReuseGraceMs)
        throw refreshStale()
      await this.storage
        .revokeSession(state.sessionId, '', REVOKE.reuseDetected, now)
        .catch((err: Error) =>
          this.log.error(`failed to revoke session after refresh token reuse: ${err.message}`),
        )
      await this.record(state.userId, 'AUTH_REFRESH_REUSED', state.userId, {
        sessionId: state.sessionId,
      })
      throw unauthorized(
        'AUTH_REFRESH_REUSED',
        'Sesi dihentikan karena terdeteksi pemakaian ulang token. Silakan masuk kembali.',
      )
    }
    if (now >= state.tokenExpiresAt || now >= state.sessionExpiresAt) throw sessionExpired()

    const cred = await this.storage.findCredentialById(state.userId)
    if (cred.status !== USER_ACTIVE) {
      await this.storage
        .revokeSession(state.sessionId, '', REVOKE.userDisabled, now)
        .catch(() => false)
      throw accountDisabledSession()
    }

    const next = newOpaqueToken()
    const refreshExpires = minDate(
      new Date(now.getTime() + this.cfg.jwt.refreshTtlSec * 1000),
      state.sessionExpiresAt,
    )
    const { clientIp, userAgent } = currentRequest()
    try {
      await this.storage.db.withTx(async () => {
        await this.storage.rotateRefreshToken(
          state.tokenId,
          {
            id: newId(),
            sessionId: state.sessionId,
            tokenHash: next.digest,
            expiresAt: refreshExpires,
          },
          now,
        )
        await this.storage.touchSession(
          state.sessionId,
          optional(clientIp),
          optional(truncate(userAgent, MAX_UA)),
          now,
        )
      })
    } catch (err) {
      if (err instanceof RefreshTokenRotated) throw refreshStale()
      throw err
    }
    return this.sessionResult(state.userId, state.sessionId, next.raw, refreshExpires)
  }

  async logout(rawRefresh: string, claims: AccessClaims | null) {
    const now = this.clock.now()
    let userId = ''
    let sessionId = ''
    if (rawRefresh.trim()) {
      const state = await this.storage
        .findRefreshToken(hashToken(rawRefresh))
        .catch(() => undefined)
      if (state) ({ userId, sessionId } = state)
    }
    if (!sessionId && claims) {
      userId = claims.userId
      sessionId = claims.sid
    }
    if (!sessionId) return
    try {
      if (await this.storage.revokeSession(sessionId, userId, REVOKE.logout, now)) {
        await this.record(userId, 'AUTH_LOGOUT', userId, { sessionId })
      }
    } catch (err) {
      this.log.warn(`failed to revoke session on logout: ${(err as Error).message}`)
    }
  }

  async loadPrincipal(userId: string, sessionId: string): Promise<Principal> {
    const row = await this.storage.findPrincipal(userId, sessionId)
    if (!row || row.sessionRevokedAt) throw sessionRevoked()
    if (this.clock.now() >= row.sessionExpiresAt) throw sessionExpired()
    if (row.status !== USER_ACTIVE) throw accountDisabledSession()

    const roles = await this.storage.listUserRoles(userId)
    const superAdmin = roles.some((r) => r.code === SUPER_ADMIN_ROLE)
    const permissions = superAdmin
      ? await this.storage.listAllPermissionCodes()
      : await this.storage.listUserPermissions(userId)
    return {
      userId: row.userId,
      sessionId,
      username: row.username,
      fullName: row.fullName,
      email: row.email,
      roles,
      permissions,
      superAdmin,
      mustChangePassword: row.mustChangePassword,
      studentId: row.studentId,
    }
  }

  async listSessions(userId: string, currentSessionId: string) {
    const recs = await this.storage.listActiveSessions(userId, this.clock.now())
    return recs.map((r) => ({
      id: r.id,
      ipAddress: r.ipAddress,
      userAgent: r.userAgent,
      createdAt: jsonTime(r.createdAt),
      lastSeenAt: jsonTime(r.lastSeenAt),
      expiresAt: jsonTime(r.expiresAt),
      current: r.id === currentSessionId,
    }))
  }

  async revokeOwnSession(p: Principal, sessionId: string) {
    if (!(await this.storage.revokeSession(sessionId, p.userId, REVOKE.byUser, this.clock.now()))) {
      throw notFound('SESSION_NOT_FOUND', 'Sesi tidak ditemukan atau sudah berakhir.')
    }
    await this.record(p.userId, 'SESSION_REVOKED', p.userId, { sessionId })
  }

  async revokeOtherOwnSessions(p: Principal) {
    const n = await this.storage.revokeUserSessions(
      p.userId,
      REVOKE.byUser,
      p.sessionId,
      this.clock.now(),
    )
    if (n > 0) await this.record(p.userId, 'SESSION_REVOKED_OTHERS', p.userId, { revoked: n })
    return n
  }

  revokeAllSessions(userId: string, reason: string) {
    return this.storage.revokeUserSessions(userId, reason, '', this.clock.now())
  }

  unlock(userId: string, actorId: string | null) {
    return this.storage.unlock(userId, actorId)
  }

  async changePassword(p: Principal, currentPassword: string, newPassword: string) {
    const now = this.clock.now()
    if (await this.blocked(RULES.changePassword, p.userId)) {
      throw tooManyRequests(
        'AUTH_RATE_LIMITED',
        'Terlalu banyak percobaan. Silakan coba beberapa menit lagi.',
      )
    }
    const cred = await this.storage.findCredentialById(p.userId)
    if (!(await verifyPassword(currentPassword, cred.passwordHash).catch(() => false))) {
      await this.hit(RULES.changePassword, p.userId)
      throw fieldInvalid('currentPassword', 'Kata sandi saat ini salah.')
    }
    const policy = checkPolicy(newPassword, cred.username)
    if (policy) throw fieldInvalid('newPassword', policy)
    if (newPassword === currentPassword) {
      throw fieldInvalid('newPassword', 'Kata sandi baru harus berbeda dari kata sandi saat ini.')
    }
    const hash = await hashPassword(newPassword)
    await this.storage.db.withTx(async () => {
      await this.storage.updatePassword(p.userId, hash, false, now, p.userId)
      const revoked = await this.storage.revokeUserSessions(
        p.userId,
        REVOKE.passwordChanged,
        p.sessionId,
        now,
      )
      await this.storage.invalidatePasswordResetTokens(p.userId, now)
      await this.recordTx(p.userId, 'AUTH_PASSWORD_CHANGED', p.userId, {
        otherSessionsRevoked: revoked,
        wasForced: cred.mustChangePassword,
      })
    })
  }

  async adminSetPassword(
    userId: string,
    username: string,
    newPassword: string,
    actorId: string | null,
  ) {
    const policy = checkPolicy(newPassword, username)
    if (policy) throw fieldInvalid('newPassword', policy)
    const hash = await hashPassword(newPassword)
    const now = this.clock.now()
    await this.storage.updatePassword(userId, hash, true, now, actorId)
    await this.storage.revokeUserSessions(userId, REVOKE.passwordReset, '', now)
    await this.storage.invalidatePasswordResetTokens(userId, now)
  }

  async issueTemporaryPassword(userId: string, actorId: string | null) {
    const cred = await this.storage.findCredentialById(userId)
    const plain = generatePassword(12)
    await this.adminSetPassword(userId, cred.username, plain, actorId)
    return plain
  }

  async forgotPassword(rawIdentity: string): Promise<string> {
    const now = this.clock.now()
    const identity = rawIdentity.trim()
    const ip = currentRequest().clientIp
    if (await this.blocked(RULES.forgotIp, ip)) {
      throw tooManyRequests(
        'AUTH_RATE_LIMITED',
        'Terlalu banyak permintaan reset kata sandi. Silakan coba beberapa menit lagi.',
      )
    }
    await this.hit(RULES.forgotIp, ip)
    if (await this.blocked(RULES.forgotIdentity, identity)) return FORGOT_MESSAGE
    await this.hit(RULES.forgotIdentity, identity)

    const cred = await this.storage.findCredentialByIdentity(identity)
    if (!cred) return FORGOT_MESSAGE
    if (cred.status !== USER_ACTIVE || !cred.email) {
      await this.record(cred.id, 'AUTH_PASSWORD_RESET_REQUESTED', cred.id, {
        sent: false,
        reason: cred.status !== USER_ACTIVE ? 'inactive' : 'no_email',
      })
      return FORGOT_MESSAGE
    }
    if (!this.mailer.enabled) {
      this.log.warn(`password reset requested but mail is disabled (userId ${cred.id})`)
      return FORGOT_MESSAGE
    }

    const token = newOpaqueToken()
    await this.storage.db.withTx(async () => {
      await this.storage.invalidatePasswordResetTokens(cred.id, now)
      await this.storage.createPasswordResetToken({
        id: newId(),
        userId: cred.id,
        tokenHash: token.digest,
        expiresAt: new Date(now.getTime() + this.cfg.auth.passwordResetTtlMs),
        requestedIp: optional(ip),
      })
      await this.recordTx(cred.id, 'AUTH_PASSWORD_RESET_REQUESTED', cred.id, { sent: true })
    })
    this.sendInBackground(
      this.resetEmail(cred, token.raw),
      `password reset email (userId ${cred.id})`,
    )
    return FORGOT_MESSAGE
  }

  async resetPassword(rawToken: string, newPassword: string) {
    const now = this.clock.now()
    const ip = currentRequest().clientIp
    if (await this.blocked(RULES.resetIp, ip)) {
      throw tooManyRequests(
        'AUTH_RATE_LIMITED',
        'Terlalu banyak percobaan. Silakan coba beberapa menit lagi.',
      )
    }
    await this.hit(RULES.resetIp, ip)

    const invalid = badRequest(
      'AUTH_RESET_TOKEN_INVALID',
      'Tautan reset kata sandi tidak valid atau sudah kedaluwarsa. Silakan minta tautan baru.',
    )
    const rec = await this.storage.findPasswordResetToken(hashToken(rawToken.trim()))
    if (!rec || rec.usedAt || now >= rec.expiresAt) throw invalid
    const cred = await this.storage.findCredentialById(rec.userId)
    if (cred.status !== USER_ACTIVE) throw invalid
    const policy = checkPolicy(newPassword, cred.username)
    if (policy) throw fieldInvalid('newPassword', policy)
    const hash = await hashPassword(newPassword)
    try {
      await this.storage.db.withTx(async () => {
        await this.storage.markPasswordResetTokenUsed(rec.id, now)
        await this.storage.updatePassword(cred.id, hash, false, now, cred.id)
        await this.storage.revokeUserSessions(cred.id, REVOKE.passwordReset, '', now)
        await this.storage.invalidatePasswordResetTokens(cred.id, now)
        await this.recordTx(cred.id, 'AUTH_PASSWORD_RESET', cred.id)
      })
    } catch (err) {
      if (err instanceof ResetTokenAlreadyUsed) throw invalid
      throw err
    }
  }

  get activationEmailAvailable() {
    return this.mailer.enabled
  }

  async prepareActivation(userId: string, actorId: string | null): Promise<() => void> {
    const now = this.clock.now()
    const cred = await this.storage.findCredentialById(userId)
    if (!cred.email) throw new Error(`account ${userId} has no email`)
    const token = newOpaqueToken()
    await this.storage.invalidatePasswordResetTokens(userId, now)
    await this.storage.createPasswordResetToken({
      id: newId(),
      userId,
      tokenHash: token.digest,
      expiresAt: new Date(now.getTime() + this.cfg.auth.activationTtlMs),
      requestedIp: optional(currentRequest().clientIp),
    })
    await this.recordTx(actorId, 'AUTH_ACTIVATION_SENT', userId, { email: cred.email })
    const msg = this.activationEmail(cred, token.raw)
    return () => {
      if (!this.activationEmailAvailable) {
        this.log.warn(`account activation prepared but mail is disabled (userId ${userId})`)
        return
      }
      this.sendInBackground(msg, `activation email (userId ${userId})`)
    }
  }

  async waitForBackground() {
    await Promise.allSettled(this.background)
  }

  onApplicationShutdown() {
    return this.waitForBackground()
  }

  private async sessionResult(
    userId: string,
    sessionId: string,
    rawRefresh: string,
    refreshExpiresAt: Date,
  ) {
    const p = await this.loadPrincipal(userId, sessionId)
    return {
      response: {
        accessToken: this.tokens.issue(userId, p.username, sessionId, this.clock.now()),
        tokenType: 'Bearer',
        expiresIn: this.cfg.jwt.accessTtlSec,
        user: userInfo(p),
      },
      refreshToken: rawRefresh,
      refreshExpiresAt,
    }
  }

  private sendInBackground(msg: MailMessage, what: string) {
    const store = currentRequest()
    const task = requestContext.run({ ...store, principal: undefined }, async () => {
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout after 30s')), 30_000).unref(),
      )
      try {
        await Promise.race([this.mailer.send(msg), timeout])
      } catch (err) {
        this.log.error(`failed to send ${what}: ${(err as Error).message}`)
      }
    })
    this.background.add(task)
    void task.finally(() => this.background.delete(task))
  }

  private async blocked(r: Rule, key: string) {
    try {
      return await this.limiter.blocked(r, key)
    } catch (err) {
      this.log.warn(`rate limiter unavailable (${r.name}): ${(err as Error).message}`)
      return false
    }
  }

  private async hit(r: Rule, key: string) {
    try {
      await this.limiter.hit(r, key)
    } catch (err) {
      this.log.warn(`rate limiter unavailable (${r.name}): ${(err as Error).message}`)
    }
  }

  private async hitLoginLimits(ip: string, ipIdentity: string) {
    await this.hit(RULES.loginIpIdentity, ipIdentity)
    await this.hit(RULES.loginIp, ip)
  }

  private record(actorId: string | null, action: string, entityId: string, after?: unknown) {
    return this.audit.tryRecord({ actorId, action, entity: ENTITY_USER, entityId, after })
  }

  private recordTx(actorId: string | null, action: string, entityId: string, after?: unknown) {
    return this.audit.record({ actorId, action, entity: ENTITY_USER, entityId, after })
  }

  private resetEmail(cred: Credential, raw: string): MailMessage {
    const link = `${this.cfg.auth.frontendBaseUrl}/reset-password?token=${encodeURIComponent(raw)}`
    const minutes = Math.floor(this.cfg.auth.passwordResetTtlMs / MINUTE)
    return {
      to: cred.email!,
      subject: 'Atur ulang kata sandi SIAKAD',
      text: `Halo ${cred.fullName},

Kami menerima permintaan untuk mengatur ulang kata sandi akun SIAKAD Anda (${cred.username}).
Buka tautan berikut dalam ${minutes} menit untuk membuat kata sandi baru:

${link}

Tautan hanya dapat dipakai satu kali. Jika Anda tidak meminta reset kata sandi, abaikan email ini;
kata sandi Anda tidak berubah.

SIAKAD Universitas Sanata Dharma
`,
      html: `<p>Halo ${escapeHtml(cred.fullName)},</p>
<p>Kami menerima permintaan untuk mengatur ulang kata sandi akun SIAKAD Anda (<strong>${escapeHtml(cred.username)}</strong>).
Klik tombol berikut dalam ${minutes} menit untuk membuat kata sandi baru:</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#800000;color:#ffffff;text-decoration:none;border-radius:6px">Atur ulang kata sandi</a></p>
<p>Atau salin tautan ini ke browser:<br><span style="word-break:break-all">${escapeHtml(link)}</span></p>
<p>Tautan hanya dapat dipakai satu kali. Jika Anda tidak meminta reset kata sandi, abaikan email ini; kata sandi Anda tidak berubah.</p>
<p>SIAKAD Universitas Sanata Dharma</p>`,
    }
  }

  private activationEmail(cred: Credential, raw: string): MailMessage {
    const link = `${this.cfg.auth.frontendBaseUrl}/reset-password?token=${encodeURIComponent(raw)}`
    const days = Math.floor(this.cfg.auth.activationTtlMs / (24 * 60 * MINUTE))
    return {
      to: cred.email!,
      subject: 'Aktivasi akun SIAKAD',
      text: `Halo ${cred.fullName},

Akun SIAKAD Universitas Sanata Dharma Anda telah dibuat.
Username: ${cred.username}

Buat kata sandi Anda melalui tautan berikut (berlaku ${days} hari, hanya dapat dipakai satu kali):

${link}

Setelah kata sandi dibuat, masuk ke SIAKAD dengan username di atas.

SIAKAD Universitas Sanata Dharma
`,
      html: `<p>Halo ${escapeHtml(cred.fullName)},</p>
<p>Akun SIAKAD Universitas Sanata Dharma Anda telah dibuat.<br>Username: <strong>${escapeHtml(cred.username)}</strong></p>
<p>Buat kata sandi Anda melalui tombol berikut (berlaku ${days} hari, hanya dapat dipakai satu kali):</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#800000;color:#ffffff;text-decoration:none;border-radius:6px">Buat kata sandi</a></p>
<p>Atau salin tautan ini ke browser:<br><span style="word-break:break-all">${escapeHtml(link)}</span></p>
<p>SIAKAD Universitas Sanata Dharma</p>`,
    }
  }
}
