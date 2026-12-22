import { z } from 'zod'
import { v } from '../common/validation'
import { named, t } from '../openapi/schemas'

export const LoginRequest = named(
  'LoginRequest',
  z.strictObject({ username: v.str(254), password: v.str(128) }),
)

export const ChangePasswordRequest = named(
  'ChangePasswordRequest',
  z.strictObject({ currentPassword: v.str(128), newPassword: v.str(128) }),
)

export const ForgotPasswordRequest = named(
  'ForgotPasswordRequest',
  z.strictObject({ identity: v.str(254) }),
)

export const ResetPasswordRequest = named(
  'ResetPasswordRequest',
  z.strictObject({ token: v.str(200), newPassword: v.str(128) }),
)

export const RoleRef = named(
  'RoleRef',
  z.object({ id: t.id(), code: z.string(), name: z.string() }),
)

export const UserInfo = named(
  'UserInfo',
  z.object({
    id: t.id(),
    username: z.string(),
    email: z.string().nullable(),
    fullName: z.string(),
    roles: z.array(RoleRef),
    permissions: z.array(z.string()),
    mustChangePassword: z.boolean(),
    studentId: t.id().nullable(),
  }),
)

export const AuthResponse = named(
  'AuthResponse',
  z.object({
    accessToken: z.string(),
    tokenType: z.string(),
    expiresIn: z.number().int(),
    user: UserInfo,
  }),
)

export const SessionInfo = named(
  'SessionInfo',
  z.object({
    id: t.id(),
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    createdAt: t.timestamp(),
    lastSeenAt: t.timestamp(),
    expiresAt: t.timestamp(),
    current: z.boolean(),
  }),
)

export const RevokeResult = named('RevokeResult', z.object({ revoked: t.int64() }))

export type UserInfoDto = z.infer<typeof UserInfo>
export type AuthResponseDto = z.infer<typeof AuthResponse>
