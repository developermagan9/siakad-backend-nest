import { Injectable } from '@nestjs/common'
import { sql, type RawBuilder } from 'kysely'
import { escapeLike, offset, orderBy, type PageParams } from '../common/pagination'
import { SUPER_ADMIN_ROLE } from '../common/permissions'
import type { RoleRef } from '../common/principal'
import type { DbTime } from '../common/time'
import { bool, Database, duplicateKey } from '../database/database.service'

export const USER_SORT = {
  username: 'u.username',
  fullName: 'u.full_name',
  status: 'u.status',
  createdAt: 'u.created_at',
  lastLoginAt: 'u.last_login_at',
}

export interface UserRow {
  id: string
  username: string
  fullName: string
  email: string | null
  status: string
  mustChangePassword: boolean
  lockedUntil: DbTime | null
  lastLoginAt: DbTime | null
  passwordChangedAt: DbTime | null
  createdAt: DbTime
  updatedAt: DbTime
  version: number
}

export interface RoleGrant {
  id: string
  code: string
  name: string
  builtin: boolean
  permissions: string[]
}

export class UsernameTaken extends Error {}
export class EmailTaken extends Error {}
export class UserVersionConflict extends Error {}

const COLUMNS = sql.raw(`
  BIN_TO_UUID(u.id) AS id, u.username, u.full_name, u.email, u.status, u.must_change_password,
  u.locked_until, u.last_login_at, u.password_changed_at, u.created_at, u.updated_at, u.version`)

type Raw = {
  id: string
  username: string
  full_name: string
  email: string | null
  status: string
  must_change_password: number
  locked_until: DbTime | null
  last_login_at: DbTime | null
  password_changed_at: DbTime | null
  created_at: DbTime
  updated_at: DbTime
  version: number
}

const toRow = (r: Raw): UserRow => ({
  id: r.id,
  username: r.username,
  fullName: r.full_name,
  email: r.email,
  status: r.status,
  mustChangePassword: bool(r.must_change_password),
  lockedUntil: r.locked_until,
  lastLoginAt: r.last_login_at,
  passwordChangedAt: r.password_changed_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  version: Number(r.version),
})

export const uuids = (ids: string[]) => sql.join(ids.map((id) => sql`UUID_TO_BIN(${id})`))

function mapDuplicate(err: unknown): never {
  const key = duplicateKey(err)
  if (key === 'uk_app_user_username') throw new UsernameTaken()
  if (key === 'uk_app_user_email') throw new EmailTaken()
  throw err
}

@Injectable()
export class UsersStorage {
  constructor(readonly db: Database) {}

  async list(p: PageParams, status: string, roleId: string, now: Date) {
    const where: RawBuilder<unknown>[] = []
    if (p.q) {
      const like = `%${escapeLike(p.q)}%`
      where.push(sql`(u.username LIKE ${like} OR u.full_name LIKE ${like} OR u.email LIKE ${like})`)
    }
    if (status === 'ACTIVE' || status === 'DISABLED') where.push(sql`u.status = ${status}`)
    if (status === 'LOCKED') where.push(sql`u.locked_until > ${now}`)
    if (roleId) {
      where.push(
        sql`EXISTS (SELECT 1 FROM user_role ur WHERE ur.user_id = u.id AND ur.role_id = UUID_TO_BIN(${roleId}))`,
      )
    }
    const whereSql = where.length ? sql` WHERE ${sql.join(where, sql` AND `)}` : sql``
    const total = Number(
      (await this.db.one(sql<{ n: number }>`SELECT COUNT(*) AS n FROM app_user u${whereSql}`))?.n ??
        0,
    )
    if (total === 0) return { rows: [], total }
    const rows = await this.db.rows(sql<Raw>`
      SELECT ${COLUMNS} FROM app_user u${whereSql}
       ORDER BY ${sql.raw(orderBy(p))}, u.id LIMIT ${p.size} OFFSET ${offset(p)}`)
    return { rows: rows.map(toRow), total }
  }

  async get(id: string, lock = false) {
    const r = await this.db.one(
      sql<Raw>`SELECT ${COLUMNS} FROM app_user u WHERE u.id = UUID_TO_BIN(${id})${lock ? sql` FOR UPDATE` : sql``}`,
    )
    return r && toRow(r)
  }

  async rolesForUsers(userIds: string[]) {
    const out = new Map<string, RoleRef[]>()
    if (userIds.length === 0) return out
    const rows = await this.db.rows(sql<RoleRef & { user_id: string }>`
      SELECT BIN_TO_UUID(ur.user_id) AS user_id, BIN_TO_UUID(r.id) AS id, r.code, r.name
        FROM user_role ur JOIN role r ON r.id = ur.role_id
       WHERE ur.user_id IN (${uuids(userIds)})
       ORDER BY r.name`)
    for (const r of rows) {
      const list = out.get(r.user_id) ?? []
      list.push({ id: r.id, code: r.code, name: r.name })
      out.set(r.user_id, list)
    }
    return out
  }

  async insert(rec: {
    id: string
    username: string
    fullName: string
    email: string | null
    passwordHash: string
    mustChangePassword: boolean
    createdBy: string | null
  }) {
    await this.db
      .exec(
        sql`
        INSERT INTO app_user (id, username, email, full_name, password_hash, status, must_change_password, created_by, updated_by)
        VALUES (UUID_TO_BIN(${rec.id}), ${rec.username}, ${rec.email}, ${rec.fullName}, ${rec.passwordHash}, 'ACTIVE',
                ${rec.mustChangePassword}, UUID_TO_BIN(${rec.createdBy}), UUID_TO_BIN(${rec.createdBy}))`,
      )
      .catch(mapDuplicate)
  }

  async updateProfile(
    id: string,
    username: string,
    email: string | null,
    fullName: string,
    version: number,
    actorId: string,
  ) {
    const n = await this.db
      .exec(
        sql`
        UPDATE app_user
           SET username = ${username}, email = ${email}, full_name = ${fullName}, updated_by = UUID_TO_BIN(${actorId}),
               version = version + 1
         WHERE id = UUID_TO_BIN(${id}) AND version = ${version}`,
      )
      .catch(mapDuplicate)
    if (n === 0) throw new UserVersionConflict()
  }

  async updateNameEmail(id: string, fullName: string, email: string | null, actorId: string) {
    await this.db
      .exec(
        sql`
        UPDATE app_user SET full_name = ${fullName}, email = ${email}, updated_by = UUID_TO_BIN(${actorId}),
               version = version + 1
         WHERE id = UUID_TO_BIN(${id})`,
      )
      .catch(mapDuplicate)
  }

  async setStatus(id: string, status: string, actorId: string) {
    await this.db.exec(sql`
      UPDATE app_user SET status = ${status}, updated_by = UUID_TO_BIN(${actorId}), version = version + 1
       WHERE id = UUID_TO_BIN(${id})`)
  }

  async replaceRoles(userId: string, roleIds: string[], actorId: string | null) {
    await this.db.exec(sql`DELETE FROM user_role WHERE user_id = UUID_TO_BIN(${userId})`)
    for (const roleId of roleIds) {
      await this.db.exec(sql`
        INSERT INTO user_role (user_id, role_id, created_by)
        VALUES (UUID_TO_BIN(${userId}), UUID_TO_BIN(${roleId}), UUID_TO_BIN(${actorId}))`)
    }
    await this.db.exec(sql`
      UPDATE app_user SET updated_by = UUID_TO_BIN(${actorId}), version = version + 1 WHERE id = UUID_TO_BIN(${userId})`)
  }

  async findRoleGrants(roleIds: string[]): Promise<RoleGrant[]> {
    if (roleIds.length === 0) return []
    const rows = await this.db.rows(sql<{
      id: string
      code: string
      name: string
      is_builtin: number
      permission_code: string | null
    }>`
      SELECT BIN_TO_UUID(r.id) AS id, r.code, r.name, r.is_builtin, rp.permission_code
        FROM role r
        LEFT JOIN (role_permission rp
                   JOIN permission p ON p.code = rp.permission_code AND p.self_service = 0)
               ON rp.role_id = r.id
       WHERE r.id IN (${uuids(roleIds)})
       ORDER BY r.name, rp.permission_code`)
    const byId = new Map<string, RoleGrant>()
    for (const r of rows) {
      let g = byId.get(r.id)
      if (!g) {
        g = { id: r.id, code: r.code, name: r.name, builtin: bool(r.is_builtin), permissions: [] }
        byId.set(r.id, g)
      }
      if (r.permission_code) g.permissions.push(r.permission_code)
    }
    return [...byId.values()]
  }

  async countOtherActiveSuperAdmins(userId: string) {
    const rows = await this.db.rows(sql<{ id: string }>`
      SELECT BIN_TO_UUID(u.id) AS id
        FROM app_user u
        JOIN user_role ur ON ur.user_id = u.id
        JOIN role r ON r.id = ur.role_id
       WHERE r.code = ${SUPER_ADMIN_ROLE} AND u.status = 'ACTIVE' AND u.id <> UUID_TO_BIN(${userId})
       FOR UPDATE`)
    return rows.length
  }

  async usernameExists(username: string) {
    const r = await this.db.one(
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM app_user WHERE username = ${username}`,
    )
    return Number(r?.n ?? 0) > 0
  }

  async findRoleIdByCode(code: string) {
    const r = await this.db.one(
      sql<{ id: string }>`SELECT BIN_TO_UUID(id) AS id FROM role WHERE code = ${code}`,
    )
    if (!r) throw new Error(`role ${code} not found`)
    return r.id
  }
}
