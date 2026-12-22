import { applyDecorators, HttpCode, SetMetadata } from '@nestjs/common'
import type { z } from 'zod'

export const API = 'api/v1'

export type Access =
  | { kind: 'public' }
  | { kind: 'login' }
  | { kind: 'all'; perms: string[] }
  | { kind: 'any'; perms: string[] }

export const Public = (): Access => ({ kind: 'public' })
export const LoginOnly = (): Access => ({ kind: 'login' })
export const Perm = (...perms: string[]): Access => ({ kind: 'all', perms })
export const AnyPerm = (...perms: string[]): Access => ({ kind: 'any', perms })

export interface RouteOp {
  id: string
  summary: string
  access: Access
  tag?: string
  query?: z.ZodObject
  body?: z.ZodType
  response?: z.ZodType
  status?: number
  errors?: number[]
  sort?: { default: string; fields: Record<string, string> }
  allowTemporaryPassword?: boolean
  security?: string[]
  setCookie?: boolean
}

export const ROUTE_OP = 'siakad:route-op'
export const ROUTE_TAG = 'siakad:route-tag'

export const statusOf = (op: RouteOp) => op.status ?? (op.response ? 200 : 204)

export const Route = (op: RouteOp) =>
  applyDecorators(SetMetadata(ROUTE_OP, op), HttpCode(statusOf(op)))

export const Tag = (name: string) => SetMetadata(ROUTE_TAG, name)

export const requiresPasswordChanged = (op: RouteOp) =>
  op.access.kind !== 'public' && !op.allowTemporaryPassword

export function describeAccess(a: Access): string {
  switch (a.kind) {
    case 'public':
      return 'publik'
    case 'login':
      return 'login'
    case 'all':
      return `izin ${a.perms.join(' + ')}`
    case 'any':
      return `salah satu izin: ${a.perms.join(', ')}`
  }
}
