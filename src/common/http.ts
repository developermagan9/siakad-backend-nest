import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { AppError, problemOf, type ProblemDetail } from './problem'
import { currentRequest } from './request-context'
import { RouteCatalog } from './route-catalog'

const log = new Logger('http')
export const REQUEST_ID = 'X-Request-Id'

export function sendProblem(req: Request, res: Response, problem: ProblemDetail) {
  const body: ProblemDetail = {
    ...problem,
    instance: problem.instance ?? req.path,
    traceId:
      problem.traceId ?? (currentRequest().traceId || String(res.getHeader(REQUEST_ID) ?? '')),
  }
  res.status(body.status).type('application/problem+json; charset=utf-8').send(JSON.stringify(body))
}

export const internalError = () =>
  problemOf(
    500,
    'INTERNAL_ERROR',
    'Terjadi kesalahan server',
    'Terjadi kesalahan tak terduga. Sertakan kode referensi saat menghubungi dukungan.',
  )

export function bodyParserProblem(err: {
  type?: string
  status?: number
}): ProblemDetail | undefined {
  if (err.type === 'entity.too.large') {
    return problemOf(
      413,
      'PAYLOAD_TOO_LARGE',
      'Data terlalu besar',
      'Ukuran data melebihi batas yang diizinkan.',
    )
  }
  if (err.type === 'entity.parse.failed') {
    return problemOf(400, 'INVALID_JSON', 'Permintaan tidak valid', 'Format JSON tidak valid.')
  }
  if (err.type === 'encoding.unsupported' || err.type === 'charset.unsupported') {
    return problemOf(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Format tidak didukung',
      'Kirim data dalam format application/json.',
    )
  }
  return undefined
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(private readonly catalog: RouteCatalog) {}

  catch(err: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<Request>()
    const res = host.switchToHttp().getResponse<Response>()
    if (res.headersSent) return
    sendProblem(req, res, this.toProblem(err, req))
  }

  private toProblem(err: unknown, req: Request): ProblemDetail {
    if (err instanceof AppError) {
      if (err.status >= 500) log.error(`${err.code}: ${err.detail}`, err.stack)
      return err.problem()
    }
    if (err instanceof HttpException && err.getStatus() === 404) {
      if (this.catalog.methodsFor(req.path).length > 0) {
        return problemOf(
          405,
          'METHOD_NOT_ALLOWED',
          'Metode tidak diizinkan',
          `Metode ${req.method} tidak didukung untuk endpoint ini.`,
        )
      }
      return problemOf(
        404,
        'NOT_FOUND',
        'Endpoint tidak ditemukan',
        'Resource yang diminta tidak tersedia.',
      )
    }
    const parsed = bodyParserProblem(err as { type?: string })
    if (parsed) return parsed
    log.error(
      `unexpected error (traceId ${currentRequest().traceId})`,
      (err as Error)?.stack ?? String(err),
    )
    return internalError()
  }
}
