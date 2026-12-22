import { z } from 'zod'
import { v } from '../common/validation'
import { named, pageOf, pageQuery, t } from '../openapi/schemas'
import { UserStatus } from '../users/users.schemas'

const LEVELS = ['D3', 'D4', 'S1', 'S2', 'S3', 'PROFESI'] as const

export const StudyProgramLevel = named('StudyProgramLevel', v.oneOf(LEVELS))
export const LecturerStatus = named('LecturerStatus', v.oneOf(['ACTIVE', 'INACTIVE']))
export const StudentStatus = named(
  'StudentStatus',
  v.oneOf(['ACTIVE', 'LEAVE', 'GRADUATED', 'DROPPED_OUT', 'INACTIVE']),
)
export const Gender = named('Gender', v.oneOf(['L', 'P']))

export const CreateFacultyRequest = named(
  'CreateFacultyRequest',
  z.strictObject({ code: v.named('unitCode'), name: v.str(150) }),
)

export const UpdateFacultyRequest = named(
  'UpdateFacultyRequest',
  z.strictObject({ code: v.named('unitCode'), name: v.str(150), version: v.version() }),
)

export const CreateStudyProgramRequest = named(
  'CreateStudyProgramRequest',
  z.strictObject({
    facultyId: v.id(),
    code: v.named('unitCode'),
    name: v.str(150),
    level: StudyProgramLevel,
  }),
)

export const UpdateStudyProgramRequest = named(
  'UpdateStudyProgramRequest',
  z.strictObject({
    facultyId: v.id(),
    code: v.named('unitCode'),
    name: v.str(150),
    level: StudyProgramLevel,
    version: v.version(),
  }),
)

export const StudyProgram = named(
  'StudyProgram',
  z.object({
    id: t.id(),
    facultyId: t.id(),
    facultyCode: z.string(),
    facultyName: z.string(),
    code: z.string(),
    name: z.string(),
    level: StudyProgramLevel,
    studentCount: z.number().int(),
    lecturerCount: z.number().int(),
    createdAt: t.timestamp(),
    updatedAt: t.timestamp(),
    version: t.int64(),
  }),
)

export const Faculty = named(
  'Faculty',
  z.object({
    id: t.id(),
    code: z.string(),
    name: z.string(),
    studyPrograms: z.array(StudyProgram),
    createdAt: t.timestamp(),
    updatedAt: t.timestamp(),
    version: t.int64(),
  }),
)

export const StudyProgramRef = named(
  'StudyProgramRef',
  z.object({ id: t.id(), code: z.string(), name: z.string(), level: StudyProgramLevel }),
)

export const StudyProgramListQuery = z.object({ facultyId: t.id() })

export const CreateLecturerRequest = named(
  'CreateLecturerRequest',
  z.strictObject({
    nidn: v.optNamed('digits', 20),
    fullName: v.str(150),
    email: v.email(254),
    studyProgramId: v.optId(),
  }),
)

export const UpdateLecturerRequest = named(
  'UpdateLecturerRequest',
  z.strictObject({
    nidn: v.optNamed('digits', 20),
    fullName: v.str(150),
    email: v.email(254),
    studyProgramId: v.optId(),
    status: LecturerStatus,
    version: v.version(),
  }),
)

export const Lecturer = named(
  'Lecturer',
  z.object({
    id: t.id(),
    nidn: z.string().nullable(),
    fullName: z.string(),
    email: z.string().nullable(),
    userId: t.id().nullable(),
    studyProgram: StudyProgramRef.nullable(),
    status: LecturerStatus,
    adviseeCount: z.number().int(),
    createdAt: t.timestamp(),
    updatedAt: t.timestamp(),
    version: t.int64(),
  }),
)

export const LecturerPage = pageOf('LecturerPage', Lecturer)

export const LecturerListQuery = pageQuery.extend({
  studyProgramId: t.id(),
  status: LecturerStatus,
})

export const CreateAccountRequest = named(
  'CreateAccountRequest',
  z.strictObject({ username: v.named('username') }),
)

export const StudentActivation = named(
  'StudentActivation',
  z.object({
    method: z.enum(['EMAIL', 'TEMPORARY_PASSWORD']),
    email: z.string().nullable(),
    temporaryPassword: z.string().nullable(),
  }),
)

export const LecturerAccountResponse = named(
  'LecturerAccountResponse',
  z.object({ lecturer: Lecturer, activation: StudentActivation }),
)

const studentFields = {
  fullName: v.str(150),
  email: v.email(254),
  studyProgramId: v.id(),
  entryYear: v.int(1950, 2100),
}

const studentOptional = {
  gender: Gender.nullish(),
  birthPlace: v.optStr(100),
  birthDate: v.optDate(),
  phone: v.optStr(30),
  address: v.optStr(500),
  advisorId: v.optId(),
}

export const CreateStudentRequest = named(
  'CreateStudentRequest',
  z.strictObject({ nim: v.named('nim'), ...studentFields, ...studentOptional }),
)

export const UpdateStudentRequest = named(
  'UpdateStudentRequest',
  z.strictObject({
    ...studentFields,
    status: StudentStatus,
    ...studentOptional,
    version: v.version(),
  }),
)

export const FacultyRef = named(
  'FacultyRef',
  z.object({ id: t.id(), code: z.string(), name: z.string() }),
)

export const AdvisorRef = named(
  'AdvisorRef',
  z.object({
    id: t.id(),
    fullName: z.string(),
    nidn: z.string().nullable(),
    email: z.string().nullable(),
  }),
)

export const StudentAccount = named(
  'StudentAccount',
  z.object({
    status: UserStatus,
    locked: z.boolean(),
    mustChangePassword: z.boolean(),
    lastLoginAt: t.timestamp().nullable(),
  }),
)

export const StudentSummary = named(
  'StudentSummary',
  z.object({
    id: t.id(),
    nim: z.string(),
    fullName: z.string(),
    studyProgram: StudyProgramRef,
    entryYear: z.number().int(),
    status: StudentStatus,
    advisorName: z.string().nullable(),
  }),
)

export const StudentDetail = named(
  'StudentDetail',
  z.object({
    id: t.id(),
    userId: t.id(),
    nim: z.string(),
    fullName: z.string(),
    email: z.string().nullable(),
    studyProgram: StudyProgramRef,
    faculty: FacultyRef,
    entryYear: z.number().int(),
    status: StudentStatus,
    gender: Gender.nullable(),
    birthPlace: z.string().nullable(),
    birthDate: z.string().nullable(),
    phone: z.string().nullable(),
    address: z.string().nullable(),
    advisor: AdvisorRef.nullable(),
    account: StudentAccount.optional(),
    createdAt: t.timestamp(),
    updatedAt: t.timestamp(),
    version: t.int64(),
  }),
)

export const StudentPage = pageOf('StudentPage', StudentSummary)

export const CreateStudentResponse = named(
  'CreateStudentResponse',
  z.object({ student: StudentDetail, activation: StudentActivation }),
)

export const StudentListQuery = pageQuery.extend({
  studyProgramId: t.id(),
  entryYear: z.number().int().min(1950).max(2100),
  status: StudentStatus,
  advisorId: t.id(),
})

export type StudyProgramDto = z.infer<typeof StudyProgram>
export type FacultyDto = z.infer<typeof Faculty>
export type LecturerDto = z.infer<typeof Lecturer>
export type StudentDetailDto = z.infer<typeof StudentDetail>
export type StudentSummaryDto = z.infer<typeof StudentSummary>
export type ActivationDto = z.infer<typeof StudentActivation>
