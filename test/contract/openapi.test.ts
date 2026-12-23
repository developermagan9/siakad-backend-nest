import type { INestApplication } from '@nestjs/common'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app'
import { RouteCatalog } from '../../src/common/route-catalog'
import { loadConfig } from '../../src/config/config'
import { buildOpenApi } from '../../src/openapi/openapi'
import go from './go-openapi.json'

type Json = Record<string, any>

let app: INestApplication
let doc: Json

beforeAll(async () => {
  app = await createApp(loadConfig({}), { logger: false })
  doc = buildOpenApi(app.get(RouteCatalog).routes, '0.1.0-dev')
})

afterAll(() => app?.close())

const operations = (spec: Json) =>
  Object.entries(spec.paths as Json).flatMap(([path, item]) =>
    Object.entries(item as Json).map(([method, op]) => ({
      key: `${method.toUpperCase()} ${path}`,
      op,
    })),
  )

const NEST_ONLY_TAGS = ['Courses']

describe('kontrak OpenAPI: semua yang ada di backend Go tetap identik', () => {
  it('setiap operasi Go ada dan identik', () => {
    const ours = new Map(operations(doc).map((o) => [o.key, o.op]))
    for (const { key, op } of operations(go)) {
      expect(ours.has(key), `${key} hilang dari Nest`).toBe(true)
      expect(ours.get(key), key).toEqual(op)
    }
  })

  it('setiap skema Go ada dan identik', () => {
    for (const [name, schema] of Object.entries(go.components.schemas as Json)) {
      expect((doc.components.schemas as Json)[name], name).toEqual(schema)
    }
  })

  it('operasi khusus Nest hanya memakai tag baru', () => {
    const goOps = new Set(operations(go).map((o) => o.key))
    for (const { key, op } of operations(doc)) {
      if (!goOps.has(key)) expect(NEST_ONLY_TAGS, key).toEqual(expect.arrayContaining(op.tags))
    }
  })

  it('komponen bersama identik', () => {
    expect(doc.components.responses).toEqual(go.components.responses)
    expect(doc.components.securitySchemes).toEqual(go.components.securitySchemes)
    expect(doc.tags.slice(0, go.tags.length)).toEqual(go.tags)
    expect(doc.tags.slice(go.tags.length).map((t: { name: string }) => t.name)).toEqual(
      NEST_ONLY_TAGS,
    )
    expect(doc.openapi).toBe(go.openapi)
  })
})
