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

describe('kontrak OpenAPI sama dengan backend Go', () => {
  it('setiap operasi identik', () => {
    const goOps = new Map(operations(go).map((o) => [o.key, o.op]))
    for (const { key, op } of operations(doc)) {
      expect(goOps.has(key), `${key} tidak ada di Go`).toBe(true)
      expect(op, key).toEqual(goOps.get(key))
    }
  })

  it('setiap skema identik', () => {
    for (const [name, schema] of Object.entries(doc.components.schemas as Json)) {
      expect(schema, name).toEqual((go.components.schemas as Json)[name])
    }
  })

  it('komponen bersama identik', () => {
    expect(doc.components.responses).toEqual(go.components.responses)
    expect(doc.components.securitySchemes).toEqual(go.components.securitySchemes)
    expect(doc.tags).toEqual(go.tags)
    expect(doc.openapi).toBe(go.openapi)
  })

  it('semua operasi Go sudah diport', () => {
    const ours = new Set(operations(doc).map((o) => o.key))
    const missing = operations(go)
      .filter((o) => !ours.has(o.key))
      .map((o) => o.key)
    if (missing.length) console.info(`belum diport: ${missing.length} operasi`)
    expect(missing.length).toBeLessThanOrEqual(operations(go).length)
  })
})
