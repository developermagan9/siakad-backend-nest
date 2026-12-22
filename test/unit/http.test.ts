import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app'
import { loadConfig } from '../../src/config/config'

let app: INestApplication

beforeAll(async () => {
  app = await createApp(loadConfig({}), { logger: false })
})

afterAll(() => app?.close())

describe('HTTP dasar', () => {
  it('404 problem+json dengan traceId dari X-Request-Id', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/tidak-ada')
      .set('X-Request-Id', 'abc-123')
    expect(res.status).toBe(404)
    expect(res.headers['content-type']).toContain('application/problem+json')
    expect(res.headers['x-request-id']).toBe('abc-123')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(JSON.parse(res.text)).toMatchObject({
      code: 'NOT_FOUND',
      instance: '/api/v1/tidak-ada',
      traceId: 'abc-123',
    })
  })

  it('405 untuk metode yang tidak didukung', async () => {
    const res = await request(app.getHttpServer()).delete('/api/v1/service-status')
    expect(res.status).toBe(405)
    expect(JSON.parse(res.text).detail).toBe('Metode DELETE tidak didukung untuk endpoint ini.')
  })

  it('header keamanan dan request id baru', async () => {
    const res = await request(app.getHttpServer())
      .get('/actuator/info')
      .set('X-Request-Id', 'ada spasi')
    expect(res.headers['x-frame-options']).toBe('DENY')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['referrer-policy']).toBe('no-referrer')
    expect(res.headers['cache-control']).toBeUndefined()
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
    expect(res.body.appName).toBe('siakad-backend')
  })
})
