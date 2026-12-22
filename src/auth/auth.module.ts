import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { Redis } from 'ioredis'
import { AuditService } from '../audit/audit.service'
import { CONFIG, type AppConfig } from '../config/config'
import { AuthController } from './auth.controller'
import { AuthGuard } from './auth.guard'
import { AuthService } from './auth.service'
import { AuthStorage } from './auth.storage'
import { Mailer } from './mailer'
import { MeController } from './me.controller'
import { MemoryCounter, RATE_LIMITER, RedisCounter, type Counter } from './rate-limit'
import { TokenService } from './tokens'

const REDIS = Symbol('REDIS')

async function connectRedis(cfg: AppConfig): Promise<Redis | null> {
  if (!cfg.redis.enabled) return null
  const client = new Redis({
    host: cfg.redis.host,
    port: cfg.redis.port,
    password: cfg.redis.password || undefined,
    db: cfg.redis.db,
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 3000,
  })
  client.on('error', () => undefined)
  try {
    await client.connect()
    await client.ping()
    return client
  } catch (err) {
    new Logger('redis').warn(
      `redis unavailable at startup; rate limits fall back to in-process memory: ${(err as Error).message}`,
    )
    client.disconnect()
    return null
  }
}

@Global()
@Module({
  controllers: [AuthController, MeController],
  providers: [
    { provide: REDIS, inject: [CONFIG], useFactory: connectRedis },
    {
      provide: RATE_LIMITER,
      inject: [REDIS],
      useFactory: (redis: Redis | null): Counter =>
        redis ? new RedisCounter(redis) : new MemoryCounter(),
    },
    AuditService,
    Mailer,
    TokenService,
    AuthStorage,
    AuthService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuditService, AuthService, TokenService],
})
export class AuthModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis | null) {}

  onApplicationShutdown() {
    this.redis?.disconnect()
  }
}
