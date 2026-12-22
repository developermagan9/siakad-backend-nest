import { Injectable } from '@nestjs/common'
import { sql } from 'kysely'
import type { RoleRef } from '../common/principal'
import { toDate, toDateOrNull, type DbTime } from '../common/time'
import { bool, Database } from '../database/database.service'

export interface Credential {
  id: string
  username: string
  email: string | null
  fullName: string
  passwordHash: string
  status: string
  mustChangePassword: boolean
  failedLoginCount: number
  lockedUntil: Date | null
}

export interface PrincipalRow {
  userId: string
  username: string
  email: string | null
  fullName: string
  status: string
  mustChangePassword: boolean
  sessionExpiresAt: Date
  sessionRevokedAt: Date | null
  studentId: string | null
}

export interface SessionRecord {
  id: string
  userId: string
  ipAddress: string | null
  userAgent: string | null
  createdAt: DbTime
  lastSeenAt: DbTime
  expiresAt: DbTime
}

export interface RefreshState {
  tokenId: string
  sessionId: string
  userId: string
  tokenExpiresAt: Date
  rotatedAt: Date | null
  sessionExpiresAt: Date
  sessionRevokedAt: Date | null
}

export interface ResetRecord {
  id: string
  userId: string
  expiresAt: Date
  usedAt: Date | null
}

export class RefreshTokenRotated extends Error {}
export class ResetTokenAlreadyUsed extends Error {}

const CREDENTIAL = sql.raw(`
  BIN_TO_UUID(id) AS id, username, email, full_name, password_hash, status,
  must_change_password, failed_login_count, locked_until`)

type CredentialRow = {
  id: string
  username: string
  email: string | null
  full_name: string
  password_hash: string
  status: string
  must_change_password: number
  failed_login_count: number
  locked_until: DbTime | null
}

const toCredential = (r: CredentialRow): Credential => ({
  id: r.id,
  username: r.username,
  email: r.email,
  fullName: r.full_name,
  passwordHash: r.password_hash,
  status: r.status,
  mustChangePassword: bool(r.must_change_password),
  failedLoginCount: r.failed_login_count,
  lockedUntil: toDateOrNull(r.locked_until),
})

@Injectable()
export class AuthStorage {
  constructor(readonly db: Database) {}

  async findCredentialByIdentity(identity: string) {
    const r = await this.db.one(
      sql<CredentialRow>`SELECT ${CREDENTIAL} FROM app_user WHERE username = ${identity} OR email = ${identity} LIMIT 1`,
    )
    return r && toCredential(r)
  }

  async findCredentialById(userId: string) {
    const r = await this.db.one(
      sql<CredentialRow>`SELECT ${CREDENTIAL} FROM app_user WHERE id = UUID_TO_BIN(${userId})`,
    )
    if (!r) throw new Error(`app_user ${userId} not found`)
    return toCredential(r)
  }

  registerFailedLogin(userId: string, maxFailures: number, lockUntil: Date) {
    return this.db.withTx(async () => {
      const row = await this.db.one(
        sql<{
          failed_login_count: number
        }>`SELECT failed_login_count FROM app_user WHERE id = UUID_TO_BIN(${userId}) FOR UPDATE`,
      )
      const count = (row?.failed_login_count ?? 0) + 1
      if (count >= maxFailures) {
        await this.db.exec(
          sql`UPDATE app_user SET failed_login_count = 0, locked_until = ${lockUntil} WHERE id = UUID_TO_BIN(${userId})`,
        )
        return lockUntil
      }
      await this.db.exec(
        sql`UPDATE app_user SET failed_login_count = ${count} WHERE id = UUID_TO_BIN(${userId})`,
      )
      return null
    })
  }

  async markLoginSuccess(userId: string, at: Date) {
    await this.db.exec(sql`
      UPDATE app_user SET failed_login_count = 0, locked_until = NULL, last_login_at = ${at}
       WHERE id = UUID_TO_BIN(${userId})`)
  }

  async unlock(userId: string, actorId: string | null) {
    const n = await this.db.exec(sql`
      UPDATE app_user
         SET failed_login_count = 0, locked_until = NULL, updated_by = UUID_TO_BIN(${actorId}), version = version + 1
       WHERE id = UUID_TO_BIN(${userId})`)
    return n > 0
  }

  async updatePassword(
    userId: string,
    hash: string,
    mustChange: boolean,
    at: Date,
    actorId: string | null,
  ) {
    const n = await this.db.exec(sql`
      UPDATE app_user
         SET password_hash = ${hash}, must_change_password = ${mustChange}, password_changed_at = ${at},
             failed_login_count = 0, locked_until = NULL,
             updated_by = UUID_TO_BIN(${actorId}), version = version + 1
       WHERE id = UUID_TO_BIN(${userId})`)
    if (n === 0) throw new Error(`app_user ${userId} not found`)
  }

  async findPrincipal(userId: string, sessionId: string): Promise<PrincipalRow | undefined> {
    const r = await this.db.one(sql<{
      user_id: string
      username: string
      email: string | null
      full_name: string
      status: string
      must_change_password: number
      session_expires_at: DbTime
      session_revoked_at: DbTime | null
      student_id: string | null
    }>`
      SELECT BIN_TO_UUID(u.id) AS user_id, u.username, u.email, u.full_name, u.status, u.must_change_password,
             s.expires_at AS session_expires_at, s.revoked_at AS session_revoked_at,
             BIN_TO_UUID(st.id) AS student_id
        FROM app_user u
        JOIN user_session s ON s.user_id = u.id
        LEFT JOIN student st ON st.user_id = u.id
       WHERE u.id = UUID_TO_BIN(${userId}) AND s.id = UUID_TO_BIN(${sessionId})`)
    return (
      r && {
        userId: r.user_id,
        username: r.username,
        email: r.email,
        fullName: r.full_name,
        status: r.status,
        mustChangePassword: bool(r.must_change_password),
        sessionExpiresAt: toDate(r.session_expires_at),
        sessionRevokedAt: toDateOrNull(r.session_revoked_at),
        studentId: r.student_id,
      }
    )
  }

  listUserRoles(userId: string) {
    return this.db.rows(sql<RoleRef>`
      SELECT BIN_TO_UUID(r.id) AS id, r.code, r.name
        FROM user_role ur JOIN role r ON r.id = ur.role_id
       WHERE ur.user_id = UUID_TO_BIN(${userId})
       ORDER BY r.name`)
  }

  async listUserPermissions(userId: string) {
    const rows = await this.db.rows(sql<{ code: string }>`
      SELECT DISTINCT rp.permission_code AS code
        FROM user_role ur JOIN role_permission rp ON rp.role_id = ur.role_id
       WHERE ur.user_id = UUID_TO_BIN(${userId})
       ORDER BY rp.permission_code`)
    return rows.map((r) => r.code)
  }

  async listAllPermissionCodes() {
    const rows = await this.db.rows(
      sql<{ code: string }>`SELECT code FROM permission ORDER BY code`,
    )
    return rows.map((r) => r.code)
  }

  async createSession(rec: {
    id: string
    userId: string
    ipAddress: string | null
    userAgent: string | null
    at: Date
    expiresAt: Date
  }) {
    await this.db.exec(sql`
      INSERT INTO user_session (id, user_id, ip_address, user_agent, created_at, last_seen_at, expires_at)
      VALUES (UUID_TO_BIN(${rec.id}), UUID_TO_BIN(${rec.userId}), ${rec.ipAddress}, ${rec.userAgent},
              ${rec.at}, ${rec.at}, ${rec.expiresAt})`)
  }

  async createRefreshToken(rec: {
    id: string
    sessionId: string
    tokenHash: string
    expiresAt: Date
  }) {
    await this.db.exec(sql`
      INSERT INTO refresh_token (id, session_id, token_hash, expires_at)
      VALUES (UUID_TO_BIN(${rec.id}), UUID_TO_BIN(${rec.sessionId}), ${rec.tokenHash}, ${rec.expiresAt})`)
  }

  async findRefreshToken(tokenHash: string): Promise<RefreshState | undefined> {
    const r = await this.db.one(sql<{
      token_id: string
      session_id: string
      user_id: string
      token_expires_at: DbTime
      rotated_at: DbTime | null
      session_expires_at: DbTime
      session_revoked_at: DbTime | null
    }>`
      SELECT BIN_TO_UUID(t.id) AS token_id, BIN_TO_UUID(t.session_id) AS session_id,
             BIN_TO_UUID(s.user_id) AS user_id, t.expires_at AS token_expires_at, t.rotated_at,
             s.expires_at AS session_expires_at, s.revoked_at AS session_revoked_at
        FROM refresh_token t JOIN user_session s ON s.id = t.session_id
       WHERE t.token_hash = ${tokenHash}`)
    return (
      r && {
        tokenId: r.token_id,
        sessionId: r.session_id,
        userId: r.user_id,
        tokenExpiresAt: toDate(r.token_expires_at),
        rotatedAt: toDateOrNull(r.rotated_at),
        sessionExpiresAt: toDate(r.session_expires_at),
        sessionRevokedAt: toDateOrNull(r.session_revoked_at),
      }
    )
  }

  rotateRefreshToken(
    oldTokenId: string,
    next: { id: string; sessionId: string; tokenHash: string; expiresAt: Date },
    at: Date,
  ) {
    return this.db.withTx(async () => {
      const n = await this.db.exec(sql`
        UPDATE refresh_token SET rotated_at = ${at}, replaced_by = UUID_TO_BIN(${next.id})
         WHERE id = UUID_TO_BIN(${oldTokenId}) AND rotated_at IS NULL`)
      if (n === 0) throw new RefreshTokenRotated()
      await this.createRefreshToken(next)
    })
  }

  async touchSession(sessionId: string, ip: string | null, userAgent: string | null, at: Date) {
    await this.db.exec(sql`
      UPDATE user_session
         SET last_seen_at = ${at}, ip_address = COALESCE(${ip}, ip_address), user_agent = COALESCE(${userAgent}, user_agent)
       WHERE id = UUID_TO_BIN(${sessionId})`)
  }

  async revokeSession(sessionId: string, userId: string, reason: string, at: Date) {
    const owner = userId ? sql` AND user_id = UUID_TO_BIN(${userId})` : sql``
    const n = await this.db.exec(sql`
      UPDATE user_session SET revoked_at = ${at}, revoke_reason = ${reason}
       WHERE id = UUID_TO_BIN(${sessionId}) AND revoked_at IS NULL${owner}`)
    return n > 0
  }

  revokeUserSessions(userId: string, reason: string, exceptSessionId: string, at: Date) {
    const except = exceptSessionId ? sql` AND id <> UUID_TO_BIN(${exceptSessionId})` : sql``
    return this.db.exec(sql`
      UPDATE user_session SET revoked_at = ${at}, revoke_reason = ${reason}
       WHERE user_id = UUID_TO_BIN(${userId}) AND revoked_at IS NULL${except}`)
  }

  async listActiveSessions(userId: string, now: Date): Promise<SessionRecord[]> {
    const rows = await this.db.rows(sql<{
      id: string
      user_id: string
      ip_address: string | null
      user_agent: string | null
      created_at: DbTime
      last_seen_at: DbTime
      expires_at: DbTime
    }>`
      SELECT BIN_TO_UUID(id) AS id, BIN_TO_UUID(user_id) AS user_id, ip_address, user_agent,
             created_at, last_seen_at, expires_at
        FROM user_session
       WHERE user_id = UUID_TO_BIN(${userId}) AND revoked_at IS NULL AND expires_at > ${now}
       ORDER BY last_seen_at DESC
       LIMIT 100`)
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      expiresAt: r.expires_at,
    }))
  }

  async createPasswordResetToken(rec: {
    id: string
    userId: string
    tokenHash: string
    expiresAt: Date
    requestedIp: string | null
  }) {
    await this.db.exec(sql`
      INSERT INTO password_reset_token (id, user_id, token_hash, expires_at, requested_ip)
      VALUES (UUID_TO_BIN(${rec.id}), UUID_TO_BIN(${rec.userId}), ${rec.tokenHash}, ${rec.expiresAt}, ${rec.requestedIp})`)
  }

  async findPasswordResetToken(tokenHash: string): Promise<ResetRecord | undefined> {
    const r = await this.db.one(sql<{
      id: string
      user_id: string
      expires_at: DbTime
      used_at: DbTime | null
    }>`
      SELECT BIN_TO_UUID(id) AS id, BIN_TO_UUID(user_id) AS user_id, expires_at, used_at
        FROM password_reset_token WHERE token_hash = ${tokenHash}`)
    return (
      r && {
        id: r.id,
        userId: r.user_id,
        expiresAt: toDate(r.expires_at),
        usedAt: toDateOrNull(r.used_at),
      }
    )
  }

  async markPasswordResetTokenUsed(tokenId: string, at: Date) {
    const n = await this.db.exec(sql`
      UPDATE password_reset_token SET used_at = ${at}
       WHERE id = UUID_TO_BIN(${tokenId}) AND used_at IS NULL`)
    if (n === 0) throw new ResetTokenAlreadyUsed()
  }

  async invalidatePasswordResetTokens(userId: string, at: Date) {
    await this.db.exec(sql`
      UPDATE password_reset_token SET used_at = ${at}
       WHERE user_id = UUID_TO_BIN(${userId}) AND used_at IS NULL`)
  }
}
