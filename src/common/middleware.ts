import { Logger } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { NextFunction, Request, Response } from 'express'
import type { ClientIpResolver } from './client-ip'
import { bodyParserProblem, internalError, REQUEST_ID, sendProblem } from './http'
import { requestContext } from './request-context'

const log = new Logger('request')

export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header(REQUEST_ID)?.trim() ?? ''
  const traceId =
    incoming && incoming.length <= 64 && !/\s/.test(incoming) ? incoming : randomUUID()
  res.setHeader(REQUEST_ID, traceId)
  res.locals.traceId = traceId
  next()
}

export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store')
  next()
}

export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = performance.now()
  res.on('finish', () => {
    const ms = (performance.now() - start).toFixed(1)
    log.log(`${req.method} ${req.path} ${res.statusCode} ${ms}ms traceId=${res.locals.traceId}`)
  })
  next()
}

export const bodyErrors = (err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err)
  sendProblem(req, res, bodyParserProblem(err as { type?: string }) ?? internalError())
}

export const clientContext =
  (resolver: ClientIpResolver) => (req: Request, res: Response, next: NextFunction) => {
    const ctx = {
      traceId: String(res.locals.traceId),
      clientIp: resolver.resolve(req.socket.remoteAddress, req.headers),
      userAgent: req.header('user-agent') ?? '',
    }
    requestContext.run(ctx, next)
  }

export const acceptsJson = (req: IncomingMessage) => {
  const type = req.headers['content-type']
  return !type || type.toLowerCase().startsWith('application/json')
}
