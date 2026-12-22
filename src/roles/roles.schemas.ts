import { z } from 'zod'
import { v } from '../common/validation'
import { named, t } from '../openapi/schemas'

export const CreateRoleRequest = named(
  'CreateRoleRequest',
  z.strictObject({
    code: v.named('roleCode'),
    name: v.str(100),
    description: v.optStr(255),
    permissions: v.list(v.item(100), 200),
  }),
)

export const UpdateRoleRequest = named(
  'UpdateRoleRequest',
  z.strictObject({
    name: v.str(100),
    description: v.optStr(255),
    permissions: v.list(v.item(100), 200),
    version: v.version(),
  }),
)

export const Permission = named(
  'Permission',
  z.object({
    code: z.string(),
    module: z.string(),
    description: z.string(),
    selfService: z.boolean(),
  }),
)

export const RoleDetail = named(
  'RoleDetail',
  z.object({
    id: t.id(),
    code: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    builtin: z.boolean(),
    permissions: z.array(z.string()),
    userCount: z.number().int(),
    createdAt: t.timestamp(),
    updatedAt: t.timestamp(),
    version: t.int64(),
  }),
)

export type RoleDto = z.infer<typeof RoleDetail>
