import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { createConnection, type Connection } from 'mysql2/promise'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import { configureApp } from '../../src/app'
import { AppModule } from '../../src/app.module'
import { AuthService } from '../../src/auth/auth.service'
import { Mailer, type MailMessage } from '../../src/auth/mailer'
import { MemoryCounter, RATE_LIMITER } from '../../src/auth/rate-limit'
import { CLOCK, type Clock } from '../../src/common/clock'
import { loadConfig } from '../../src/config/config'
import { UsersService } from '../../src/users/users.service'

export const SUPER_USER = 'superadmin'
export const SUPER_PASS = 'Siakad2026x'

const envOr = (k: string, def: string) => process.env[k] || def
export const enabled = process.env.SIAKAD_INTEGRATION === '1'

class TestClock implements Clock {
  private t = Date.now()
  now = () => new Date(this.t)
  advance(ms: number) {
    this.t += ms
  }
}

class FakeMailer {
  readonly sent: MailMessage[] = []
  get enabled() {
    return true
  }
  async send(msg: MailMessage) {
    this.sent.push(msg)
  }
}

const RESET = [
  'SET FOREIGN_KEY_CHECKS = 0',
  'TRUNCATE TABLE audit_log',
  'TRUNCATE TABLE course_prerequisite',
  'TRUNCATE TABLE course',
  'TRUNCATE TABLE refresh_token',
  'TRUNCATE TABLE user_session',
  'TRUNCATE TABLE password_reset_token',
  'TRUNCATE TABLE student',
  'TRUNCATE TABLE lecturer',
  'TRUNCATE TABLE study_program',
  'TRUNCATE TABLE faculty',
  'TRUNCATE TABLE room',
  'TRUNCATE TABLE academic_term',
  'TRUNCATE TABLE user_role',
  'TRUNCATE TABLE app_user',
  'DELETE FROM role_permission WHERE role_id IN (SELECT id FROM role WHERE is_builtin = 0)',
  'DELETE FROM role WHERE is_builtin = 0',
  "UPDATE role SET name = 'Mahasiswa', description = 'Peran bawaan mahasiswa, diberikan otomatis saat data mahasiswa dibuat. Izinnya dapat disesuaikan Super Admin.', version = 0 WHERE code = 'MAHASISWA'",
  "DELETE FROM role_permission WHERE role_id = (SELECT id FROM role WHERE code = 'MAHASISWA')",
  "INSERT INTO role_permission (role_id, permission_code) SELECT id, 'student:read_own' FROM role WHERE code = 'MAHASISWA'",
  'SET FOREIGN_KEY_CHECKS = 1',
]

export interface Resp {
  status: number
  body: any
  text: string
  cookies: string[]
  code: string
  fieldErr(field: string): string | undefined
}

const toResp = (r: request.Response): Resp => {
  const body = r.text ? safeJson(r.text) : undefined
  const raw = r.headers['set-cookie'] as unknown
  return {
    status: r.status,
    body,
    text: r.text,
    cookies: Array.isArray(raw) ? (raw as string[]) : raw ? [String(raw)] : [],
    code: body?.code ?? '',
    fieldErr: (field) =>
      (body?.errors as { field: string; message: string }[] | undefined)?.find(
        (e) => e.field === field,
      )?.message,
  }
}

const safeJson = (text: string) => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export class Client {
  token = ''
  private readonly agent: ReturnType<typeof request.agent>

  constructor(private readonly env: TestEnv) {
    this.agent = request.agent(env.url)
  }

  async do(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<Resp> {
    let req = this.agent[method.toLowerCase() as 'get'](path)
    if (this.token) req = req.set('Authorization', `Bearer ${this.token}`)
    if (body !== undefined)
      req = req.set('Content-Type', 'application/json').send(JSON.stringify(body))
    return toResp(await req)
  }

  async login(username: string, password: string) {
    const r = await this.do('POST', '/api/v1/auth/login', { username, password })
    if (r.status === 200) this.token = r.body.accessToken
    return r
  }

  async mustLogin(username: string, password: string) {
    const r = await this.login(username, password)
    if (r.status !== 200) throw new Error(`login ${username}: ${r.status} ${r.text}`)
    return r.body.user
  }

  async refresh() {
    const r = await this.do('POST', '/api/v1/auth/refresh')
    if (r.status === 200) this.token = r.body.accessToken
    return r
  }

  refreshCookie(): string {
    const jar = (
      this.agent as unknown as {
        jar: { getCookie(n: string, o: object): { value: string } | undefined }
      }
    ).jar
    const url = new URL(this.env.url)
    return (
      jar.getCookie('siakad_refresh_token', {
        domain: url.hostname,
        path: '/api/v1/auth',
        secure: false,
        script: false,
      })?.value ?? ''
    )
  }

  async refreshWith(token: string) {
    return toResp(
      await request(this.env.url)
        .post('/api/v1/auth/refresh')
        .set('Cookie', `siakad_refresh_token=${token}`),
    )
  }
}

export class TestEnv {
  url = ''
  readonly clock = new TestClock()
  readonly mail = new FakeMailer()
  app!: NestExpressApplication
  admin!: Connection

  static async create(): Promise<TestEnv> {
    const e = new TestEnv()
    const database = envOr('SIAKAD_IT_DB_NAME', 'siakad_test')
    if (!database.endsWith('_test'))
      throw new Error(`refusing to run against ${database}: must end with _test`)
    const host = envOr('SIAKAD_IT_DB_HOST', '127.0.0.1')
    const port = Number(envOr('SIAKAD_IT_DB_PORT', '3316'))
    e.admin = await createConnection({
      host,
      port,
      database,
      user: envOr('SIAKAD_IT_ADMIN_USER', 'siakad_migrator'),
      password: envOr('SIAKAD_IT_ADMIN_PASS', 'migrator_dev'),
      allowPublicKeyRetrieval: true,
      timezone: 'Z',
    })
    for (const stmt of RESET) await e.admin.query(stmt)

    const cfg = loadConfig({
      DB_HOST: host,
      DB_PORT: String(port),
      DB_NAME: database,
      DB_USER: envOr('SIAKAD_IT_APP_USER', 'siakad_app'),
      DB_PASSWORD: envOr('SIAKAD_IT_APP_PASS', 'siakad_app_dev'),
      JWT_SECRET: 'integration-test-secret-integration-test-secret',
      REDIS_ENABLED: 'false',
      MAIL_ENABLED: 'false',
    })
    const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(cfg)] })
      .overrideProvider(CLOCK)
      .useValue(e.clock)
      .overrideProvider(Mailer)
      .useValue(e.mail)
      .overrideProvider(RATE_LIMITER)
      .useValue(new MemoryCounter(() => e.clock.now().getTime()))
      .compile()
    e.app = moduleRef.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    })
    configureApp(e.app, cfg)
    await e.app.init()
    await e.app.listen(0, '127.0.0.1')
    e.url = `http://127.0.0.1:${(e.app.getHttpServer().address() as AddressInfo).port}`
    return e
  }

  async close() {
    await this.app?.close()
    await this.admin?.end()
  }

  client() {
    return new Client(this)
  }

  async waitForMail() {
    await this.app.get(AuthService).waitForBackground()
  }

  async exec(query: string, args: (string | number | null)[] = []) {
    await this.admin.execute(query, args)
  }

  async count(query: string, args: (string | number | null)[] = []): Promise<number> {
    const [rows] = await this.admin.query(query, args)
    const first = (rows as Record<string, unknown>[])[0]
    return first ? Number(Object.values(first)[0]) : 0
  }

  async roleId(code: string): Promise<string> {
    const [rows] = await this.admin.query('SELECT BIN_TO_UUID(id) AS id FROM role WHERE code = ?', [
      code,
    ])
    return (rows as { id: string }[])[0]!.id
  }

  permissionCount() {
    return this.count('SELECT COUNT(*) FROM permission')
  }

  async seedSuperAdmin() {
    await this.app
      .get(UsersService)
      .createSuperAdmin(SUPER_USER, 'Super Admin', 'superadmin@siakad.test', SUPER_PASS, false)
    await this.exec('UPDATE app_user SET must_change_password = 0 WHERE username = ?', [SUPER_USER])
  }

  async loginFresh(username: string, tempPass: string, newPass: string) {
    const c = this.client()
    const user = await c.mustLogin(username, tempPass)
    if (user.mustChangePassword !== true)
      throw new Error(`new users must change their password: ${JSON.stringify(user)}`)
    const r = await c.do('POST', '/api/v1/me/password', {
      currentPassword: tempPass,
      newPassword: newPass,
    })
    if (r.status !== 204) throw new Error(`change password: ${r.status} ${r.text}`)
    return c
  }
}

export function resetToken(text: string): string {
  const marker = '/reset-password?token='
  const idx = text.indexOf(marker)
  if (idx < 0) throw new Error(`no reset link in email: ${text}`)
  return decodeURIComponent(text.slice(idx + marker.length).split(/\s/)[0]!)
}

export async function createUser(
  c: Client,
  username: string,
  fullName: string,
  email: string,
  password: string,
  roleIds: string[] = [],
) {
  const body: Record<string, unknown> = { username, fullName, password, roleIds }
  if (email) body.email = email
  const r = await c.do('POST', '/api/v1/users', body)
  if (r.status !== 201) throw new Error(`create user ${username}: ${r.status} ${r.text}`)
  return r.body
}

export async function createRole(c: Client, code: string, name: string, permissions: string[]) {
  const r = await c.do('POST', '/api/v1/roles', { code, name, permissions })
  if (r.status !== 201) throw new Error(`create role ${code}: ${r.status} ${r.text}`)
  return r.body
}

export async function userId(c: Client, username: string): Promise<string> {
  const r = await c.do('GET', `/api/v1/users?q=${encodeURIComponent(username)}`)
  const u = (r.body.items as { id: string; username: string }[]).find(
    (x) => x.username === username,
  )
  if (!u) throw new Error(`user ${username} not found: ${r.text}`)
  return u.id
}
