import { z } from 'zod'

export const schemas = z.globalRegistry

export const named = <T extends z.ZodType>(id: string, schema: T): T => {
  schemas.add(schema, { ...schemas.get(schema), id })
  return schema
}

export const t = {
  id: () => z.string().meta({ format: 'uuid' }),
  int64: () => z.number().int().meta({ format: 'int64' }),
  timestamp: () => z.string().meta({ format: 'date-time' }),
}

export const FieldErrorSchema = named(
  'FieldError',
  z.object({ field: z.string(), message: z.string() }),
)

export const ProblemDetailSchema = named(
  'ProblemDetail',
  z.object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
    instance: z.string().optional(),
    code: z.string(),
    traceId: t.id().optional(),
    errors: z.array(FieldErrorSchema).optional(),
  }),
)

export const pageOf = <T extends z.ZodType>(id: string, item: T) =>
  named(
    id,
    z.object({
      items: z.array(item),
      page: z.number().int(),
      size: z.number().int(),
      totalItems: t.int64(),
      totalPages: z.number().int(),
    }),
  )

export const pageQuery = z.object({
  page: z.number().int().min(0).default(0),
  size: z.number().int().min(1).max(100).default(20),
  sort: z.string(),
  q: z.string().max(100).describe('Kata kunci pencarian'),
})

export const MessageResponseSchema = named('MessageResponse', z.object({ message: z.string() }))
