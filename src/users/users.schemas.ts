import { z } from 'zod'
import { RoleRef } from '../auth/auth.schemas'
import { v } from '../common/validation'
import { named, pageOf, pageQuery, t } from '../openapi/schemas'

export const UserStatus = named('UserStatus', v.oneOf(['ACTIVE', 'DISABLED']))

export const CreateUserRequest = named(
  'CreateUserRequest',
  z.strictObject({
    username: v.named('username'),
    fullName: v.str(150),
    email: v.email(254),
    password: v.str(128),
    roleIds: v.list(v.idItem(), 20),
  }),
)

export const UpdateUserRequest = named(
  'UpdateUserRequest',
  z.strictObject({
    username: v.named('username'),
    fullName: v.str(150),
    email: v.email(254),
    version: v.version(),
  }),
)

export const SetRolesRequest = named(
  'SetRolesRequest',
  z.strictObject({ roleIds: v.list(v.idItem(), 20) }),
)

export const SetStatusRequest = named('SetStatusRequest', z.strictObject({ status: UserStatus }))

export const AdminResetPasswordRequest = named(
  'AdminResetPasswordRequest',
  z.strictObject({ newPassword: v.str(128) }),
)

const summaryShape = {
  id: t.id(),
  username: z.string(),
  fullName: z.string(),
  email: z.string().nullable(),
  status: UserStatus,
  locked: z.boolean(),
  lockedUntil: t.timestamp().nullable(),
  mustChangePassword: z.boolean(),
  roles: z.array(RoleRef),
  lastLoginAt: t.timestamp().nullable(),
  createdAt: t.timestamp(),
}

export const UserSummary = named('UserSummary', z.object(summaryShape))

export const UserDetail = named(
  'UserDetail',
  z.object({
    ...summaryShape,
    passwordChangedAt: t.timestamp().nullable(),
    updatedAt: t.timestamp(),
    version: t.int64(),
  }),
)

export const UserPage = pageOf('UserPage', UserSummary)

export const UserListQuery = pageQuery.extend({
  status: z.enum(['ACTIVE', 'DISABLED', 'LOCKED']),
  roleId: t.id(),
})

export type UserSummaryDto = z.infer<typeof UserSummary>
export type UserDetailDto = z.infer<typeof UserDetail>
