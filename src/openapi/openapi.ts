import { STATUS_CODES } from 'node:http'
import { z } from 'zod'
import type { CatalogRoute } from '../common/route-catalog'
import { describeAccess, requiresPasswordChanged, statusOf, type RouteOp } from '../common/route'
import { schemas } from './schemas'

type Json = Record<string, any>

const REF = '#/components/schemas/'
const FORMATS_WITHOUT_PATTERN = new Set(['date', 'date-time', 'uuid', 'email'])

const STANDARD_RESPONSES: [number, string, string][] = [
  [400, 'BadRequest', 'Validasi gagal / permintaan tidak valid'],
  [401, 'Unauthorized', 'Belum login atau token tidak valid'],
  [403, 'Forbidden', 'Tidak memiliki izin, atau kata sandi sementara belum diganti'],
  [404, 'NotFound', 'Data tidak ditemukan'],
  [409, 'Conflict', 'Konflik data (duplikat, versi berubah, atau masih dipakai)'],
  [429, 'TooManyRequests', 'Terlalu banyak percobaan, coba lagi nanti'],
]

const TAGS = [
  { name: 'Auth', description: 'Login, sesi, dan reset kata sandi (publik)' },
  { name: 'Me', description: 'Akun pengguna yang sedang masuk' },
  { name: 'Users', description: 'Manajemen pengguna' },
  { name: 'Roles', description: 'Peran dan izin' },
  { name: 'Status' },
  { name: 'Academic', description: 'Fakultas, program studi, dosen, dan mahasiswa' },
  { name: 'Rooms', description: 'Ruang kuliah' },
  { name: 'AcademicTerms', description: 'Periode akademik (tahun akademik dan semester)' },
  { name: 'Courses', description: 'Mata kuliah dan prasyarat' },
]

const DESCRIPTION = `Backend API SIAKAD Universitas Sanata Dharma (NestJS modular monolith).

Autentikasi: access token (JWT, 15 menit) dikirim sebagai \`Authorization: Bearer <token>\`;
refresh token disimpan browser sebagai cookie HttpOnly \`siakad_refresh_token\` (path
\`/api/v1/auth\`) dan diputar setiap \`POST /auth/refresh\`.

Error memakai RFC 7807 (\`application/problem+json\`) dengan \`code\` stabil dan \`traceId\`.
`

function clean(node: any): any {
  if (Array.isArray(node)) return node.map(clean)
  if (!node || typeof node !== 'object') return node
  const out: Json = {}
  for (const [k, v] of Object.entries(node)) {
    if (k === '$id' || k === 'definitions' || k === '$schema') continue
    if (k === 'additionalProperties' && v === false) continue
    if (k === 'minimum' && v === Number.MIN_SAFE_INTEGER) continue
    if (k === 'maximum' && v === Number.MAX_SAFE_INTEGER) continue
    out[k] = k === '$ref' ? String(v).replace('#/definitions/', REF) : clean(v)
  }
  if (FORMATS_WITHOUT_PATTERN.has(out.format)) delete out.pattern
  if (Array.isArray(out.allOf) && out.allOf.length === 1 && !out.nullable) {
    const { allOf, ...rest } = out
    return { ...rest, ...allOf[0] }
  }
  return out
}

function schemaOf(schema: z.ZodType, io: 'input' | 'output'): Json {
  const id = schemas.get(schema)?.id
  if (id) return { $ref: REF + id }
  return clean(z.toJSONSchema(schema, { target: 'openapi-3.0', io }))
}

function errorStatuses(path: string, op: RouteOp) {
  const set = new Set(op.errors ?? [])
  if (op.access.kind !== 'public') set.add(401)
  if (op.access.kind === 'all' || op.access.kind === 'any' || requiresPasswordChanged(op)) {
    set.add(403)
  }
  if (op.body || op.query) set.add(400)
  if (path.includes('{')) set.add(404)
  return [...set].sort((a, b) => a - b)
}

function parameters(path: string, op: RouteOp) {
  const params: Json[] = []
  for (const [, name] of path.matchAll(/\{([^}]+)\}/g)) {
    const schema: Json = { type: 'string' }
    if (name === 'id' || name!.endsWith('Id')) schema.format = 'uuid'
    params.push({ in: 'path', name, required: true, schema })
  }
  if (op.query) {
    const props = (schemaOf(op.query, 'input').properties ?? {}) as Json
    for (const [name, schema] of Object.entries(props)) {
      const p: Json = { in: 'query', name, schema }
      if (schema.description) p.description = schema.description
      if (name === 'sort' && op.sort) {
        p.description = `Field: ${Object.keys(op.sort.fields).sort().join(', ')} (format field,asc|desc)`
        schema.default = op.sort.default
      }
      params.push(p)
    }
  }
  return params
}

function operation(path: string, tag: string | undefined, op: RouteOp): Json {
  const status = statusOf(op)
  const success: Json = { description: STATUS_CODES[status] }
  if (op.response) {
    success.content = { 'application/json': { schema: schemaOf(op.response, 'output') } }
  }
  if (op.setCookie) {
    success.headers = {
      'Set-Cookie': {
        description: 'Refresh token (HttpOnly, path /api/v1/auth)',
        schema: { type: 'string' },
      },
    }
  }
  const responses: Json = { [status]: success }
  for (const code of errorStatuses(path, op)) {
    const std = STANDARD_RESPONSES.find(([s]) => s === code)
    if (std) responses[code] = { $ref: `#/components/responses/${std[1]}` }
  }

  const out: Json = {
    description: `Akses: ${describeAccess(op.access)}.`,
    operationId: op.id,
    summary: op.summary,
    responses,
  }
  if (tag) out.tags = [tag]
  const params = parameters(path, op)
  if (params.length) out.parameters = params
  if (op.body) {
    out.requestBody = {
      content: { 'application/json': { schema: schemaOf(op.body, 'input') } },
      required: true,
    }
  }
  const security = op.security ?? (op.access.kind === 'public' ? undefined : ['bearerAuth'])
  if (security) out.security = security.map((s) => (s ? { [s]: [] } : {}))
  return out
}

export function buildOpenApi(routes: CatalogRoute[], version: string): Json {
  const paths: Json = {}
  const ids = new Set<string>()
  for (const r of routes) {
    if (!r.op) continue
    if (ids.has(r.op.id)) throw new Error(`openapi: duplicate operationId ${r.op.id}`)
    ids.add(r.op.id)
    const path = r.path.replace(/:([A-Za-z]+)/g, '{$1}')
    paths[path] ??= {}
    paths[path][r.method.toLowerCase()] = operation(path, r.tag, r.op)
  }

  const all = z.toJSONSchema(schemas, {
    target: 'openapi-3.0',
    uri: (id) => REF + id,
    io: 'output',
  }).schemas
  const used = referenced({ paths }, all)
  const componentSchemas: Json = {}
  for (const name of [...used].sort()) componentSchemas[name] = clean(all[name])

  const responses: Json = {}
  for (const [, name, description] of STANDARD_RESPONSES) {
    responses[name] = {
      content: { 'application/problem+json': { schema: { $ref: `${REF}ProblemDetail` } } },
      description,
    }
  }

  return {
    openapi: '3.0.3',
    info: { description: DESCRIPTION, title: 'SIAKAD API', version },
    servers: [{ url: '/' }],
    tags: TAGS,
    paths,
    components: {
      schemas: componentSchemas,
      responses,
      securitySchemes: {
        bearerAuth: { bearerFormat: 'JWT', scheme: 'bearer', type: 'http' },
        refreshCookie: { in: 'cookie', name: 'siakad_refresh_token', type: 'apiKey' },
      },
    },
  }
}

function referenced(root: Json, all: Record<string, unknown>) {
  const used = new Set<string>(['ProblemDetail'])
  const queue: unknown[] = [root, all.ProblemDetail]
  while (queue.length) {
    const node = queue.pop()
    if (Array.isArray(node)) queue.push(...node)
    else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === '$ref' && typeof v === 'string' && v.startsWith(REF)) {
          const name = v.slice(REF.length)
          if (!used.has(name)) {
            used.add(name)
            queue.push(all[name])
          }
        } else queue.push(v)
      }
    }
  }
  return used
}
