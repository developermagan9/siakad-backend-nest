export interface AppConfig {
  buildMode: string
  timezone: string
  port: number
  apiPrefix: string
  trustedProxies: string[]
  corsOrigins: string[]
  info: AppInfo
  jwt: { secret: string; accessTtlSec: number; refreshTtlSec: number }
  auth: {
    maxFailedLogins: number
    lockoutMs: number
    sessionMaxAgeMs: number
    refreshReuseGraceMs: number
    passwordResetTtlMs: number
    activationTtlMs: number
    frontendBaseUrl: string
  }
  db: {
    host: string
    port: number
    user: string
    password: string
    database: string
    poolSize: number
    allowPublicKeyRetrieval: boolean
  }
  redis: { enabled: boolean; host: string; port: number; password: string; db: number }
  mail: {
    enabled: boolean
    host: string
    port: number
    username: string
    password: string
    from: string
    startTls: boolean
  }
}

export interface AppInfo {
  version: string
  tag: string
  hashCommit: string
  buildTime: string
  appName: string
  appDesc: string
}

export const CONFIG = Symbol('CONFIG')
const DEV_JWT_SECRET = 'dev-change-me-in-production'
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const list = (v: string | undefined, def: string[]) =>
  v === undefined
    ? def
    : v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
const bool = (v: string | undefined, def: boolean) =>
  v === undefined ? def : ['1', 'true', 'yes'].includes(v.toLowerCase())
const int = (v: string | undefined, def: number) => {
  const n = Number.parseInt(v ?? '', 10)
  return Number.isFinite(n) ? n : def
}

export function isProduction(cfg: Pick<AppConfig, 'buildMode'>) {
  return ['prod', 'production', 'staging'].includes(cfg.buildMode.toLowerCase())
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const profile = (env.SIAKAD_PROFILE ?? env.SPRING_PROFILES_ACTIVE ?? '').toLowerCase()
  const local = profile === 'local'
  const db = { host: 'localhost', port: 3316, database: 'siakad' }
  const url = env.DB_URL?.match(/^(?:jdbc:)?mysql:\/\/([^:/?]+)(?::(\d+))?\/([^?]+)/)
  if (url) Object.assign(db, { host: url[1], port: int(url[2], 3306), database: url[3] })

  const cfg: AppConfig = {
    buildMode: env.BUILD_MODE ?? 'local',
    timezone: env.TZ_CAMPUS ?? 'Asia/Jakarta',
    port: int(env.SERVER_PORT, 8080),
    apiPrefix: 'api/v1',
    trustedProxies: list(env.TRUSTED_PROXIES, ['127.0.0.1/32', '::1/128']),
    corsOrigins: list(env.CORS_ORIGINS, ['http://localhost:5173', 'http://127.0.0.1:5173']),
    info: {
      version: env.APP_VERSION ?? '0.1.0-dev',
      tag: env.APP_TAG ?? 'v0.1.0',
      hashCommit: env.GIT_COMMIT ?? 'local',
      buildTime: env.BUILD_TIME ?? 'development',
      appName: 'siakad-backend',
      appDesc: 'SIAKAD Universitas Sanata Dharma - Backend API',
    },
    jwt: {
      secret: env.JWT_SECRET ?? DEV_JWT_SECRET,
      accessTtlSec: int(env.JWT_ACCESS_TTL_SEC, 900),
      refreshTtlSec: int(env.JWT_REFRESH_TTL_SEC, 604_800),
    },
    auth: {
      maxFailedLogins: 5,
      lockoutMs: 15 * MINUTE,
      sessionMaxAgeMs: 720 * HOUR,
      refreshReuseGraceMs: 10_000,
      passwordResetTtlMs: 30 * MINUTE,
      activationTtlMs: 168 * HOUR,
      frontendBaseUrl: env.FRONTEND_BASE_URL ?? 'http://localhost:5173',
    },
    db: {
      host: env.DB_HOST ?? db.host,
      port: int(env.DB_PORT, db.port),
      user: env.DB_USER ?? 'siakad_app',
      password: env.DB_PASSWORD ?? env.DB_PASS ?? 'siakad_app_dev',
      database: env.DB_NAME ?? db.database,
      poolSize: int(env.DB_POOL_SIZE, 10),
      allowPublicKeyRetrieval: bool(
        env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL,
        !isProduction({ buildMode: env.BUILD_MODE ?? 'local' }),
      ),
    },
    redis: {
      enabled: bool(env.REDIS_ENABLED, local),
      host: env.REDIS_HOST ?? 'localhost',
      port: int(env.REDIS_PORT, 6389),
      password: env.REDIS_PASSWORD ?? '',
      db: int(env.REDIS_DB, 0),
    },
    mail: {
      enabled: bool(env.MAIL_ENABLED, local),
      host: env.MAIL_HOST ?? 'localhost',
      port: int(env.MAIL_PORT, 1035),
      username: env.MAIL_USERNAME ?? '',
      password: env.MAIL_PASSWORD ?? '',
      from: env.MAIL_FROM ?? 'SIAKAD Universitas Sanata Dharma <no-reply@siakad.local>',
      startTls: bool(env.MAIL_STARTTLS, false),
    },
  }

  if (isProduction(cfg) && (cfg.jwt.secret === DEV_JWT_SECRET || cfg.jwt.secret.length < 32)) {
    throw new Error('JWT_SECRET wajib diisi minimal 32 karakter di production')
  }
  return cfg
}
