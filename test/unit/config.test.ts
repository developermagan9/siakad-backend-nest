import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config/config'

describe('loadConfig', () => {
  it('bawaan sama dengan config.yaml Go', () => {
    const c = loadConfig({})
    expect(c.port).toBe(8080)
    expect(c.db).toMatchObject({
      host: 'localhost',
      port: 3316,
      user: 'siakad_app',
      database: 'siakad',
    })
    expect(c.redis.enabled).toBe(false)
    expect(c.jwt.accessTtlSec).toBe(900)
  })

  it('DB_URL dan profil local', () => {
    const c = loadConfig({
      DB_URL: 'jdbc:mysql://db:3307/siakad_test?x=1',
      SIAKAD_PROFILE: 'local',
    })
    expect(c.db).toMatchObject({ host: 'db', port: 3307, database: 'siakad_test' })
    expect(c.redis.enabled && c.mail.enabled).toBe(true)
  })

  it('production wajib JWT_SECRET kuat', () => {
    expect(() => loadConfig({ BUILD_MODE: 'production' })).toThrow()
    expect(
      loadConfig({ BUILD_MODE: 'production', JWT_SECRET: 'x'.repeat(32) }).db
        .allowPublicKeyRetrieval,
    ).toBe(false)
  })
})
