import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import cookieParser from 'cookie-parser'
import express from 'express'
import { AppModule } from './app.module'
import { ClientIpResolver } from './common/client-ip'
import {
  acceptsJson,
  bodyErrors,
  clientContext,
  requestId,
  requestLogger,
  securityHeaders,
} from './common/middleware'
import type { AppConfig } from './config/config'

export function configureApp(app: NestExpressApplication, cfg: AppConfig) {
  app.set('trust proxy', false)
  app.set('x-powered-by', false)
  app.enableShutdownHooks()
  app.use(requestId, requestLogger, securityHeaders)
  app.enableCors({
    origin: cfg.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Accept', 'Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['ETag', 'Location', 'X-Request-Id'],
    credentials: true,
    maxAge: 600,
  })
  app.use(
    cookieParser(),
    express.json({ limit: '1mb', strict: false, type: acceptsJson }),
    bodyErrors,
    clientContext(new ClientIpResolver(cfg.trustedProxies)),
  )
  return app
}

export async function createApp(cfg: AppConfig, options: { logger?: false } = {}) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(cfg), {
    bodyParser: false,
    ...options,
  })
  configureApp(app, cfg)
  await app.init()
  return app
}
