import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AuditService } from '../audit/audit.service'
import { isId, newId } from '../common/ids'
import { SUPER_ADMIN_ROLE } from '../common/permissions'
import { hasPermission, type Principal } from '../common/principal'
import { conflict, fieldInvalid, forbidden, notFound, versionConflict } from '../common/problem'
import type { CreateRoleRequest, UpdateRoleRequest } from './roles.schemas'
import { RoleCodeTaken, RolesStorage, RoleVersionConflict } from './roles.storage'

const roleNotFound = () => notFound('ROLE_NOT_FOUND', 'Peran tidak ditemukan.')
const trim = (s: string | null | undefined) => s?.trim() || null
const dedupe = (codes: string[]) => [...new Set(codes.map((c) => c.trim()).filter(Boolean))].sort()
const symmetricDiff = (a: string[], b: string[]) => [
  ...a.filter((x) => !b.includes(x)),
  ...b.filter((x) => !a.includes(x)),
]

@Injectable()
export class RolesService {
  constructor(
    private readonly storage: RolesStorage,
    private readonly audit: AuditService,
  ) {}

  permissions() {
    return this.storage.listPermissions()
  }

  list() {
    return this.storage.list()
  }

  async get(id: string) {
    if (!isId(id)) throw roleNotFound()
    const role = await this.storage.get(id)
    if (!role) throw roleNotFound()
    return role
  }

  async create(actor: Principal, req: z.infer<typeof CreateRoleRequest>) {
    const code = req.code.trim()
    const name = req.name.trim()
    if (!name) throw fieldInvalid('name', 'Wajib diisi.')
    const perms = dedupe(req.permissions)
    const id = newId()
    await this.storage.db.withTx(async () => {
      await this.checkPermissions(actor, perms)
      try {
        await this.storage.insert({
          id,
          code,
          name,
          description: trim(req.description),
          createdBy: actor.userId,
        })
      } catch (err) {
        if (err instanceof RoleCodeTaken) {
          throw conflict('ROLE_CODE_TAKEN', 'Kode peran sudah dipakai.').withField(
            'code',
            'Kode peran sudah dipakai.',
          )
        }
        throw err
      }
      await this.storage.replacePermissions(id, perms)
      await this.record(actor, 'ROLE_CREATED', id, undefined, { code, name, permissions: perms })
    })
    return this.get(id)
  }

  async update(actor: Principal, id: string, req: z.infer<typeof UpdateRoleRequest>) {
    const name = req.name.trim()
    if (!name) throw fieldInvalid('name', 'Wajib diisi.')
    const perms = dedupe(req.permissions)
    await this.storage.db.withTx(async () => {
      const before = await this.lockEditable(id, false)
      if (before.version !== req.version) throw versionConflict()
      await this.checkPermissions(actor, symmetricDiff(before.permissions, perms))
      try {
        await this.storage.update(id, name, trim(req.description), req.version, actor.userId)
      } catch (err) {
        if (err instanceof RoleVersionConflict) throw versionConflict()
        throw err
      }
      await this.storage.replacePermissions(id, perms)
      await this.record(
        actor,
        'ROLE_UPDATED',
        id,
        { name: before.name, description: before.description, permissions: before.permissions },
        { name, description: trim(req.description), permissions: perms },
      )
    })
    return this.get(id)
  }

  async delete(actor: Principal, id: string) {
    await this.storage.db.withTx(async () => {
      const before = await this.lockEditable(id, true)
      if (before.userCount > 0) {
        throw conflict(
          'ROLE_IN_USE',
          `Peran masih dipakai oleh ${before.userCount} pengguna. Lepaskan peran dari pengguna tersebut terlebih dahulu.`,
        )
      }
      await this.checkPermissions(actor, before.permissions)
      await this.storage.delete(id)
      await this.record(actor, 'ROLE_DELETED', id, {
        code: before.code,
        name: before.name,
        permissions: before.permissions,
      })
    })
  }

  private async lockEditable(id: string, forDelete: boolean) {
    if (!isId(id)) throw roleNotFound()
    const role = await this.storage.get(id, true)
    if (!role) throw roleNotFound()
    if (role.code === SUPER_ADMIN_ROLE) {
      throw forbidden('ROLE_BUILTIN', 'Peran Super Admin tidak dapat diubah atau dihapus.')
    }
    if (role.builtin && forDelete)
      throw forbidden('ROLE_BUILTIN', 'Peran bawaan tidak dapat dihapus.')
    return role
  }

  private async checkPermissions(actor: Principal, codes: string[]) {
    if (codes.length === 0) return
    const flags = await this.storage.permissionFlags(codes)
    for (const c of codes) {
      const selfService = flags.get(c)
      if (selfService === undefined) throw fieldInvalid('permissions', `Izin "${c}" tidak dikenal.`)
      if (!selfService && !hasPermission(actor, c)) {
        throw forbidden(
          'PERMISSION_GRANT_FORBIDDEN',
          `Anda tidak dapat memberikan atau mencabut izin ${c} karena Anda sendiri tidak memilikinya.`,
        )
      }
    }
  }

  private record(actor: Principal, action: string, id: string, before?: unknown, after?: unknown) {
    return this.audit.record({
      actorId: actor.userId,
      action,
      entity: 'role',
      entityId: id,
      before,
      after,
    })
  }
}
