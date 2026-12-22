import { z } from 'zod'
import { v } from '../common/validation'
import { named, pageOf, pageQuery, t } from '../openapi/schemas'

export const Semester = named('Semester', v.oneOf(['GANJIL', 'GENAP', 'PENDEK']))
export const KrsStatus = named('KrsStatus', z.enum(['NOT_SCHEDULED', 'UPCOMING', 'OPEN', 'CLOSED']))

const termFields = {
  startYear: v.int(2000, 2100),
  semester: Semester,
  startDate: v.date(),
  endDate: v.date(),
  krsStartDate: v.optDate(),
  krsEndDate: v.optDate(),
}

export const CreateAcademicTermRequest = named(
  'CreateAcademicTermRequest',
  z.strictObject(termFields),
)
export const UpdateAcademicTermRequest = named(
  'UpdateAcademicTermRequest',
  z.strictObject({ ...termFields, version: v.version() }),
)

export const AcademicTerm = named(
  'AcademicTerm',
  z.object({
    id: t.id(),
    code: z.string(),
    startYear: z.number().int(),
    academicYear: z.string(),
    semester: Semester,
    name: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    krsStartDate: z.string().nullable(),
    krsEndDate: z.string().nullable(),
    isActive: z.boolean(),
    krsStatus: KrsStatus,
    createdAt: t.timestamp(),
    updatedAt: t.timestamp(),
    version: t.int64(),
  }),
)

export const AcademicTermPage = pageOf('AcademicTermPage', AcademicTerm)

export const AcademicTermListQuery = pageQuery.extend({
  startYear: z.number().int().min(2000).max(2100),
  semester: Semester,
})

export type AcademicTermDto = z.infer<typeof AcademicTerm>
export type SemesterValue = z.infer<typeof Semester>
export type KrsStatusValue = z.infer<typeof KrsStatus>
export type TermInput = z.infer<typeof UpdateAcademicTermRequest>
