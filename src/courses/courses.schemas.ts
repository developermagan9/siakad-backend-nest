import { z } from 'zod'
import { StudyProgramRef } from '../academic/academic.schemas'
import { v } from '../common/validation'
import { named, pageOf, pageQuery, t } from '../openapi/schemas'

export const CourseType = named('CourseType', v.oneOf(['WAJIB', 'PILIHAN']))
export const CourseStatus = named('CourseStatus', v.oneOf(['ACTIVE', 'INACTIVE']))

const courseFields = {
  studyProgramId: v.id(),
  code: v.named('unitCode'),
  name: v.str(150),
  credits: v.int(1, 24),
  semester: v.int(1, 14),
  type: CourseType,
  description: v.optStr(1000),
  prerequisiteIds: v.list(v.idItem(), 20).optional(),
}

export const CreateCourseRequest = named('CreateCourseRequest', z.strictObject(courseFields))
export const UpdateCourseRequest = named(
  'UpdateCourseRequest',
  z.strictObject({ ...courseFields, status: CourseStatus, version: v.version() }),
)

export const CourseRef = named(
  'CourseRef',
  z.object({ id: t.id(), code: z.string(), name: z.string(), credits: z.number().int() }),
)

export const Course = named(
  'Course',
  z.object({
    id: t.id(),
    studyProgram: StudyProgramRef,
    code: z.string(),
    name: z.string(),
    credits: z.number().int(),
    semester: z.number().int(),
    type: CourseType,
    status: CourseStatus,
    description: z.string().nullable(),
    prerequisites: z.array(CourseRef),
    requiredByCount: z.number().int(),
    createdAt: t.timestamp(),
    updatedAt: t.timestamp(),
    version: t.int64(),
  }),
)

export const CoursePage = pageOf('CoursePage', Course)

export const CourseListQuery = pageQuery.extend({
  studyProgramId: t.id(),
  type: CourseType,
  status: CourseStatus,
  semester: z.number().int().min(1).max(14),
})

export type CourseDto = z.infer<typeof Course>
export type CourseRefDto = z.infer<typeof CourseRef>
export type CourseInput = z.infer<typeof UpdateCourseRequest>
