import { Injectable } from '@nestjs/common'
import { sql } from 'kysely'
import { jsonTime, type DbTime } from '../common/time'
import { bool, Database, duplicateKey } from '../database/database.service'
import type { RoleDto } from './roles.schemas'

export class RoleCodeTaken extends Error {}
export class RoleVersionConflict extends Error {}

type Raw = {
  id: string
  code: string
  name: string
  description: string | null
  is_builtin: number
  user_count: number
  created_at: DbTime
  updated_at: DbTime
  version: number
}

const SELECT = sql.raw(`
  SELECT BIN_TO_UUID(r.id) AS id, r.code, r.name, r.description, r.is_builtin,
         (SELECT COUNT(*) FROM user_role ur WHERE ur.role_id = r.id) AS user_count,
         r.created_at, r.updated_at, r.version
    FROM role r`)

const toDto = (r: Raw, permissions: string[] = []): RoleDto => ({
  id: r.id,
  code: r.code,
  name: r.name,
  description: r.description,
  builtin: bool(r.is_builtin),
  permissions,
  userCount: Number(r.user_count),
  createdAt: jsonTime(r.created_at),
  updatedAt: jsonTime(r.updated_at),
  version: Number(r.version),
})

@Injectable()
export class RolesStorage {
  constructor(readonly db: Database) {}

  async listPermissions() {
    const rows = await this.db.rows(sql<{
      code: string
      module: string
      description: string
      self_service: number
    }>`
      SELECT code, module, description, self_service FROM permission ORDER BY sort_order, code`)
    return rows.map((r) => ({
      code: r.code,
      module: r.module,
      description: r.description,
      selfService: bool(r.self_service),
    }))
  }

  async permissionFlags(codes: string[]) {
    const out = new Map<string, boolean>()
    if (codes.length === 0) return out
    const rows = await this.db.rows(sql<{ code: string; self_service: number }>`
      SELECT code, self_service FROM permission WHERE code IN (${sql.join(codes)})`)
    for (const r of rows) out.set(r.code, bool(r.self_service))
    return out
  }

  async list() {
    const rows = await this.db.rows(sql<Raw>`${SELECT} ORDER BY r.is_builtin DESC, r.name`)
    const perms = await this.permissionsByRole('')
    return rows.map((r) => toDto(r, perms.get(r.id)))
  }

  async get(id: string, lock = false) {
    const r = await this.db.one(
      sql<Raw>`${SELECT} WHERE r.id = UUID_TO_BIN(${id})${lock ? sql` FOR UPDATE` : sql``}`,
    )
    if (!r) return undefined
    return toDto(r, (await this.permissionsByRole(id)).get(r.id))
  }

  private async permissionsByRole(roleId: string) {
    const where = roleId ? sql` WHERE rp.role_id = UUID_TO_BIN(${roleId})` : sql``
    const rows = await this.db.rows(sql<{ role_id: string; code: string }>`
      SELECT BIN_TO_UUID(rp.role_id) AS role_id, rp.permission_code AS code
        FROM role_permission rp JOIN permission p ON p.code = rp.permission_code${where}
       ORDER BY p.sort_order, p.code`)
    const out = new Map<string, string[]>()
    for (const r of rows) out.set(r.role_id, [...(out.get(r.role_id) ?? []), r.code])
    return out
  }

  async insert(rec: {
    id: string
    code: string
    name: string
    description: string | null
    createdBy: string
  }) {
    try {
      await this.db.exec(sql`
        INSERT INTO role (id, code, name, description, is_builtin, created_by, updated_by)
        VALUES (UUID_TO_BIN(${rec.id}), ${rec.code}, ${rec.name}, ${rec.description}, 0,
                UUID_TO_BIN(${rec.createdBy}), UUID_TO_BIN(${rec.createdBy}))`)
    } catch (err) {
      if (duplicateKey(err) === 'uk_role_code') throw new RoleCodeTaken()
      throw err
    }
  }

  async update(
    id: string,
    name: string,
    description: string | null,
    version: number,
    actorId: string,
  ) {
    const n = await this.db.exec(sql`
      UPDATE role SET name = ${name}, description = ${description}, updated_by = UUID_TO_BIN(${actorId}),
             version = version + 1
       WHERE id = UUID_TO_BIN(${id}) AND version = ${version}`)
    if (n === 0) throw new RoleVersionConflict()
  }

  async replacePermissions(roleId: string, codes: string[]) {
    await this.db.exec(sql`DELETE FROM role_permission WHERE role_id = UUID_TO_BIN(${roleId})`)
    if (codes.length === 0) return
    const values = sql.join(codes.map((c) => sql`(UUID_TO_BIN(${roleId}), ${c})`))
    await this.db.exec(sql`INSERT INTO role_permission (role_id, permission_code) VALUES ${values}`)
  }

  async delete(id: string) {
    const n = await this.db.exec(
      sql`DELETE FROM role WHERE id = UUID_TO_BIN(${id}) AND is_builtin = 0`,
    )
    if (n === 0) throw new Error(`role ${id} not found`)
  }
}
