import { describe, expect, it } from 'vitest'
import {
  checkPolicy,
  generatePassword,
  hashPassword,
  verifyPassword,
} from '../../src/auth/password'
import { MemoryCounter } from '../../src/auth/rate-limit'
import { jsonTime } from '../../src/common/time'

const GO_HASH =
  '$argon2id$v=19$m=65536,t=1,p=4$Yu66GIKLfynb1PPsJDn9WQ$vUEOR6QPKWm+Y42DuAWY/1RmvgOpDNuxQFXMtVCi1mQ'

describe('password', () => {
  it.each([
    ['Rahasia123', 'budi', true],
    ['pendek1', 'budi', false],
    ['tanpaangka', 'budi', false],
    ['12345678', 'budi', false],
    ['budi2026xx', 'Budi', false],
    ['Password123', 'x', false],
    ['Kata sandi 2026', 'budi', true],
    ['ab1', 'ab', false],
  ])('kebijakan %s / %s → %s', (pw, user, ok) => {
    expect(checkPolicy(pw, user) === '').toBe(ok)
  })

  it('password acak memenuhi kebijakan', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const pw = generatePassword(12)
      expect(pw).toHaveLength(12)
      expect(checkPolicy(pw, '235314001')).toBe('')
      seen.add(pw)
    }
    expect(seen.size).toBeGreaterThanOrEqual(195)
  })

  it('hash argon2id kompatibel dengan Go', async () => {
    const hash = await hashPassword('Sup3rAdm1n')
    expect(hash.startsWith('$argon2id$v=19$m=65536,t=1,p=4$')).toBe(true)
    expect(await verifyPassword('Sup3rAdm1n', hash)).toBe(true)
    expect(await verifyPassword('wrong-password', hash)).toBe(false)
    await expect(verifyPassword('abc', '$bcrypt$invalid')).rejects.toThrow()
  })

  it('memverifikasi hash buatan backend Go', async () => {
    expect(await verifyPassword('Siakad2026', GO_HASH)).toBe(true)
    expect(await verifyPassword('Siakad2027', GO_HASH)).toBe(false)
  })
})

describe('MemoryCounter', () => {
  it('memblokir setelah batas dan reset setelah jendela', async () => {
    let now = 0
    const c = new MemoryCounter(() => now)
    const rule = { name: 'r', max: 2, windowMs: 1000 }
    await c.hit(rule, 'A')
    expect(await c.blocked(rule, 'a')).toBe(false)
    await c.hit(rule, 'a')
    expect(await c.blocked(rule, 'A')).toBe(true)
    now = 1000
    expect(await c.blocked(rule, 'a')).toBe(false)
    await c.hit(rule, 'a')
    await c.reset(rule, 'a')
    expect(await c.blocked(rule, 'a')).toBe(false)
  })
})

describe('jsonTime', () => {
  it('format RFC3339 seperti Go', () => {
    expect(jsonTime('2026-12-22 09:43:23.123400')).toBe('2026-12-22T09:43:23.1234Z')
    expect(jsonTime('2026-12-22 09:43:23.000000')).toBe('2026-12-22T09:43:23Z')
    expect(jsonTime(new Date('2026-01-02T03:04:05.600Z'))).toBe('2026-01-02T03:04:05.6Z')
  })
})
