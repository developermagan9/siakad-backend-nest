import { Inject, Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AuditService } from '../audit/audit.service'
import { AuthService, REVOKE } from '../auth/auth.service'
import { checkPolicy, generatePassword, hashPassword } from '../auth/password'
import { CLOCK, type Clock } from '../common/clock'
import { isId, newId } from '../common/ids'
import { newPage, type PageParams } from '../common/pagination'
import { SUPER_ADMIN_ROLE } from '../common/permissions'
import { hasAll, type Principal, type RoleRef } from '../common/principal'
import { conflict, fieldInvalid, forbidden, notFound, versionConflict } from '../common/problem'
import { jsonTime, jsonTimeOrNull, toDate } from '../common/time'
import type {
  CreateUserRequest,
  SetRolesRequest,
  SetStatusRequest,
  UpdateUserRequest,
  UserDetailDto,
  UserSummaryDto,
} from './users.schemas'
import {
  EmailTaken,
  UsernameTaken,
  UsersStorage,
  UserVersionConflict,
  type RoleGrant,
  type UserRow,
} from './users.storage'

const ENTITY = 'app_user'

export const userNotFound = () => notFound('USER_NOT_FOUND', 'Pengguna tidak ditemukan.')

export function mapUserStorageError(err: unknown): never {
  if (err instanceof UsernameTaken) {
    throw conflict('USER_USERNAME_TAKEN', 'Username sudah dipakai pengguna lain.').withField(
      'username',
      'Username sudah dipakai.',
    )
  }
  if (err instanceof EmailTaken) {
    throw conflict('USER_EMAIL_TAKEN', 'Email sudah dipakai pengguna lain.').withField(
      'email',
      'Email sudah dipakai.',
    )
  }
  if (err instanceof UserVersionConflict) throw versionConflict()
  throw err
}

export const normalizeEmail = (email: string | null | undefined) => email?.trim() || null

const dedupe = (ids: string[]) => [
  ...new Set(ids.map((v) => v.trim().toLowerCase()).filter(Boolean)),
]
const hasRole = (roles: RoleRef[], code: string) => roles.some((r) => r.code === code)

function checkAssignable(actor: Principal, grants: RoleGrant[]) {
  for (const g of grants) {
    if (g.code === SUPER_ADMIN_ROLE && !actor.superAdmin) {
      throw forbidden(
        'ROLE_ASSIGN_FORBIDDEN',
        'Hanya Super Admin yang dapat memberikan atau mencabut peran Super Admin.',
      )
    }
    if (!hasAll(actor, g.permissions)) {
      throw forbidden(
        'ROLE_ASSIGN_FORBIDDEN',
        `Anda tidak dapat memberikan atau mencabut peran ${g.name} karena memuat izin yang tidak Anda miliki.`,
      )
    }
  }
}

@Injectable()
export class UsersService {
  constructor(
    private readonly storage: UsersStorage,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(p: PageParams, status: string, roleId: string) {
    if (!['', 'ACTIVE', 'DISABLED', 'LOCKED'].includes(status)) {
      throw fieldInvalid('status', 'Status harus ACTIVE, DISABLED, atau LOCKED.')
    }
    if (roleId && !isId(roleId)) throw fieldInvalid('roleId', 'ID peran tidak valid.')
    const now = this.clock.now()
    const { rows, total } = await this.storage.list(p, status, roleId, now)
    const roles = await this.storage.rolesForUsers(rows.map((r) => r.id))
    return newPage(
      rows.map((r) => this.summary(r, roles.get(r.id) ?? [], now)),
      p,
      total,
    )
  }

  async get(id: string): Promise<UserDetailDto> {
    if (!isId(id)) throw userNotFound()
    const row = await this.storage.get(id)
    if (!row) throw userNotFound()
    const roles = await this.storage.rolesForUsers([row.id])
    return {
      ...this.summary(row, roles.get(row.id) ?? [], this.clock.now()),
      passwordChangedAt: jsonTimeOrNull(row.passwordChangedAt),
      updatedAt: jsonTime(row.updatedAt),
      version: row.version,
    }
  }

  async sessions(id: string) {
    await this.get(id)
    return this.auth.listSessions(id, '')
  }

  async create(actor: Principal, req: z.infer<typeof CreateUserRequest>) {
    const username = req.username.trim()
    const fullName = req.fullName.trim()
    const email = normalizeEmail(req.email)
    if (!fullName) throw fieldInvalid('fullName', 'Wajib diisi.')
    const policy = checkPolicy(req.password, username)
    if (policy) throw fieldInvalid('password', policy)
    const roleIds = dedupe(req.roleIds)
    const hash = await hashPassword(req.password)
    const id = newId()
    await this.storage.db.withTx(async () => {
      const grants = await this.resolveAssignableRoles(actor, roleIds)
      await this.storage
        .insert({
          id,
          username,
          fullName,
          email,
          passwordHash: hash,
          mustChangePassword: true,
          createdBy: actor.userId,
        })
        .catch(mapUserStorageError)
      if (roleIds.length) await this.storage.replaceRoles(id, roleIds, actor.userId)
      await this.record(actor, 'USER_CREATED', id, undefined, {
        username,
        fullName,
        email,
        roles: grants.map((g) => g.code),
      })
    })
    return this.get(id)
  }

  async update(actor: Principal, id: string, req: z.infer<typeof UpdateUserRequest>) {
    const username = req.username.trim()
    const fullName = req.fullName.trim()
    const email = normalizeEmail(req.email)
    if (!fullName) throw fieldInvalid('fullName', 'Wajib diisi.')
    await this.storage.db.withTx(async () => {
      const { row: before } = await this.lockTarget(actor, id)
      if (before.version !== req.version) throw versionConflict()
      await this.storage
        .updateProfile(id, username, email, fullName, req.version, actor.userId)
        .catch(mapUserStorageError)
      await this.record(
        actor,
        'USER_UPDATED',
        id,
        { username: before.username, fullName: before.fullName, email: before.email },
        { username, fullName, email },
      )
    })
    return this.get(id)
  }

  async setRoles(actor: Principal, id: string, req: z.infer<typeof SetRolesRequest>) {
    if (actor.userId === id)
      throw forbidden('USER_SELF_FORBIDDEN', 'Anda tidak dapat mengubah peran akun sendiri.')
    const roleIds = dedupe(req.roleIds)
    await this.storage.db.withTx(async () => {
      const { roles: current } = await this.lockTarget(actor, id)
      const grants = await this.resolveAssignableRoles(actor, roleIds)
      const removed = current.filter((c) => !grants.some((g) => g.id === c.id)).map((c) => c.id)
      if (removed.length) checkAssignable(actor, await this.storage.findRoleGrants(removed))
      if (hasRole(current, SUPER_ADMIN_ROLE) && !grants.some((g) => g.code === SUPER_ADMIN_ROLE)) {
        await this.ensureAnotherSuperAdmin(id)
      }
      await this.storage.replaceRoles(id, roleIds, actor.userId)
      await this.record(
        actor,
        'USER_ROLES_CHANGED',
        id,
        { roles: current.map((r) => r.code) },
        { roles: grants.map((g) => g.code) },
      )
    })
    return this.get(id)
  }

  async setStatus(actor: Principal, id: string, req: z.infer<typeof SetStatusRequest>) {
    if (actor.userId === id)
      throw forbidden('USER_SELF_FORBIDDEN', 'Anda tidak dapat mengubah status akun sendiri.')
    await this.storage.db.withTx(async () => {
      const { row: before, roles } = await this.lockTarget(actor, id)
      if (before.status === req.status) return
      let revoked = 0
      if (req.status === 'DISABLED') {
        if (hasRole(roles, SUPER_ADMIN_ROLE)) await this.ensureAnotherSuperAdmin(id)
        revoked = await this.auth.revokeAllSessions(id, REVOKE.userDisabled)
      }
      await this.storage.setStatus(id, req.status, actor.userId)
      await this.record(
        actor,
        'USER_STATUS_CHANGED',
        id,
        { status: before.status },
        { status: req.status, sessionsRevoked: revoked },
      )
    })
    return this.get(id)
  }

  async unlock(actor: Principal, id: string) {
    await this.storage.db.withTx(async () => {
      const { row: before } = await this.lockTarget(actor, id)
      await this.auth.unlock(id, actor.userId)
      await this.record(actor, 'USER_UNLOCKED', id, {
        lockedUntil: jsonTimeOrNull(before.lockedUntil),
      })
    })
    return this.get(id)
  }

  async resetPassword(actor: Principal, id: string, newPassword: string) {
    if (actor.userId === id) {
      throw forbidden(
        'USER_SELF_FORBIDDEN',
        'Gunakan menu Ganti Kata Sandi untuk akun Anda sendiri.',
      )
    }
    await this.storage.db.withTx(async () => {
      const { row: target } = await this.lockTarget(actor, id)
      await this.auth.adminSetPassword(id, target.username, newPassword, actor.userId)
      await this.record(actor, 'USER_PASSWORD_RESET_BY_ADMIN', id, undefined, {
        sessionsRevoked: true,
      })
    })
  }

  async revokeSessions(actor: Principal, id: string) {
    if (actor.userId === id) {
      throw forbidden(
        'USER_SELF_FORBIDDEN',
        'Gunakan menu Sesi Aktif untuk mengakhiri sesi akun Anda sendiri.',
      )
    }
    return this.storage.db.withTx(async () => {
      await this.lockTarget(actor, id)
      const revoked = await this.auth.revokeAllSessions(id, REVOKE.byAdmin)
      await this.record(actor, 'USER_SESSIONS_REVOKED', id, undefined, { revoked })
      return revoked
    })
  }

  async createLinkedAccount(
    actor: Principal,
    input: { username: string; fullName: string; email: string | null; roleCode: string },
  ) {
    const roleId = await this.storage.findRoleIdByCode(input.roleCode)
    const grants = await this.resolveAssignableRoles(actor, [roleId])
    const hash = await hashPassword(generatePassword(16))
    const id = newId()
    const email = normalizeEmail(input.email)
    await this.storage
      .insert({
        id,
        username: input.username.trim(),
        fullName: input.fullName.trim(),
        email,
        passwordHash: hash,
        mustChangePassword: true,
        createdBy: actor.userId,
      })
      .catch(mapUserStorageError)
    await this.storage.replaceRoles(id, [roleId], actor.userId)
    await this.record(actor, 'USER_CREATED', id, undefined, {
      username: input.username,
      fullName: input.fullName,
      email,
      roles: grants.map((g) => g.code),
      linked: true,
    })
    return id
  }

  updateLinkedAccount(actor: Principal, userId: string, fullName: string, email: string | null) {
    return this.storage
      .updateNameEmail(userId, fullName.trim(), normalizeEmail(email), actor.userId)
      .catch(mapUserStorageError)
  }

  async createSuperAdmin(
    username: string,
    fullName: string,
    email: string | null,
    plain: string,
    ifNotExists: boolean,
  ) {
    username = username.trim()
    fullName = fullName.trim()
    if (!username || !fullName) throw new Error('username and full name are required')
    const policy = checkPolicy(plain, username)
    if (policy) throw new Error(policy)
    if (await this.storage.usernameExists(username)) {
      if (ifNotExists) return false
      throw new Error(`username "${username}" already exists`)
    }
    const hash = await hashPassword(plain)
    const id = newId()
    await this.storage.db.withTx(async () => {
      const roleId = await this.storage.findRoleIdByCode(SUPER_ADMIN_ROLE)
      await this.storage.insert({
        id,
        username,
        fullName,
        email: normalizeEmail(email),
        passwordHash: hash,
        mustChangePassword: true,
        createdBy: null,
      })
      await this.storage.replaceRoles(id, [roleId], null)
      await this.audit.record({
        actorId: null,
        action: 'USER_BOOTSTRAP',
        entity: ENTITY,
        entityId: id,
        after: { username, roles: [SUPER_ADMIN_ROLE] },
      })
    })
    return true
  }

  private async lockTarget(
    actor: Principal,
    id: string,
  ): Promise<{ row: UserRow; roles: RoleRef[] }> {
    if (!isId(id)) throw userNotFound()
    const row = await this.storage.get(id, true)
    if (!row) throw userNotFound()
    const roles = (await this.storage.rolesForUsers([id])).get(id) ?? []
    if (hasRole(roles, SUPER_ADMIN_ROLE) && !actor.superAdmin) {
      throw forbidden(
        'USER_SUPER_ADMIN_PROTECTED',
        'Hanya Super Admin yang dapat mengubah akun Super Admin.',
      )
    }
    return { row, roles }
  }

  private async resolveAssignableRoles(actor: Principal, roleIds: string[]) {
    const grants = await this.storage.findRoleGrants(roleIds)
    if (grants.length !== roleIds.length)
      throw fieldInvalid('roleIds', 'Satu atau lebih peran tidak ditemukan.')
    checkAssignable(actor, grants)
    return grants
  }

  private async ensureAnotherSuperAdmin(userId: string) {
    if ((await this.storage.countOtherActiveSuperAdmins(userId)) === 0) {
      throw conflict('LAST_SUPER_ADMIN', 'Harus ada minimal satu Super Admin aktif.')
    }
  }

  private record(actor: Principal, action: string, id: string, before?: unknown, after?: unknown) {
    return this.audit.record({
      actorId: actor.userId,
      action,
      entity: ENTITY,
      entityId: id,
      before,
      after,
    })
  }

  private summary(r: UserRow, roles: RoleRef[], now: Date): UserSummaryDto {
    const locked = r.lockedUntil !== null && now < toDate(r.lockedUntil)
    return {
      id: r.id,
      username: r.username,
      fullName: r.fullName,
      email: r.email,
      status: r.status as UserSummaryDto['status'],
      locked,
      lockedUntil: locked ? jsonTime(r.lockedUntil!) : null,
      mustChangePassword: r.mustChangePassword,
      roles,
      lastLoginAt: jsonTimeOrNull(r.lastLoginAt),
      createdAt: jsonTime(r.createdAt),
    }
  }
}
