import { createParamDecorator, type ExecutionContext } from '@nestjs/common'
import type { Request } from 'express'
import type { z } from 'zod'
import { AppError, badRequest } from './problem'
import { parseWith } from './validation'

const BodyParam = createParamDecorator((data: { zodSchema: z.ZodType }, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<Request>()
  const type = req.headers['content-type']
  if (type && !type.toLowerCase().startsWith('application/json')) {
    throw new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Format tidak didukung',
      'Kirim data dalam format application/json.',
    )
  }
  if (req.body === undefined) throw badRequest('INVALID_JSON', 'Body permintaan kosong.')
  return parseWith(data.zodSchema, req.body)
})

export const JsonBody = (schema: z.ZodType) => BodyParam({ zodSchema: schema })
