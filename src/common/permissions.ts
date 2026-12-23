export const SUPER_ADMIN_ROLE = 'SUPER_ADMIN'
export const MAHASISWA_ROLE = 'MAHASISWA'
export const DOSEN_ROLE = 'DOSEN'

export const P = {
  userRead: 'user:read',
  userWrite: 'user:write',
  roleRead: 'role:read',
  roleWrite: 'role:write',
  facultyRead: 'faculty:read',
  facultyWrite: 'faculty:write',
  lecturerRead: 'lecturer:read',
  lecturerWrite: 'lecturer:write',
  studentRead: 'student:read',
  studentWrite: 'student:write',
  studentReadOwn: 'student:read_own',
  roomRead: 'room:read',
  roomWrite: 'room:write',
  academicTermRead: 'academic_term:read',
  academicTermWrite: 'academic_term:write',
  courseRead: 'course:read',
  courseWrite: 'course:write',
} as const

export const ALL_PERMISSIONS: string[] = Object.values(P)
