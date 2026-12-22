export interface RoleRef {
  id: string
  code: string
  name: string
}

export interface Principal {
  userId: string
  sessionId: string
  username: string
  fullName: string
  email: string | null
  roles: RoleRef[]
  permissions: string[]
  superAdmin: boolean
  mustChangePassword: boolean
  studentId: string | null
}

export const hasPermission = (p: Principal, perm: string) =>
  p.superAdmin || p.permissions.includes(perm)
export const hasAll = (p: Principal, perms: string[]) => perms.every((x) => hasPermission(p, x))
export const hasAny = (p: Principal, perms: string[]) => perms.some((x) => hasPermission(p, x))
