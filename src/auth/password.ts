import argon2 from 'argon2'
import { randomInt } from 'node:crypto'

const OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 64 * 1024,
  timeCost: 1,
  parallelism: 4,
  hashLength: 32,
} as const

export const hashPassword = (plain: string) => argon2.hash(plain, OPTIONS)

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  if (!plain || !hash) return false
  if (!hash.startsWith('$argon2id$')) throw new Error('invalid argon2id hash format')
  return argon2.verify(hash, plain)
}

const COMMON = new Set([
  'password1',
  'password123',
  'passw0rd',
  'qwerty123',
  'abc12345',
  'admin123',
  'admin12345',
  '12345678a',
  'a12345678',
  'iloveyou1',
  'welcome1',
  'letmein1',
  'superadmin1',
  'sanatadharma1',
  'usd12345',
])

export function checkPolicy(plain: string, username: string): string {
  const length = [...plain].length
  if (length < 8) return 'Kata sandi minimal 8 karakter.'
  if (length > 128) return 'Kata sandi maksimal 128 karakter.'
  if (!/\p{L}/u.test(plain) || !/\p{Nd}/u.test(plain)) {
    return 'Kata sandi harus mengandung huruf dan angka.'
  }
  const lower = plain.toLowerCase()
  const user = username.trim().toLowerCase()
  if (Buffer.byteLength(user) >= 3 && lower.includes(user)) {
    return 'Kata sandi tidak boleh mengandung username.'
  }
  if (COMMON.has(lower)) return 'Kata sandi terlalu mudah ditebak. Gunakan kombinasi lain.'
  return ''
}

const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ'
const DIGITS = '23456789'

export function generatePassword(length = 12): string {
  const n = Math.max(length, 10)
  const all = LETTERS + DIGITS
  const pick = (set: string) => set[randomInt(set.length)]!
  const out = [pick(LETTERS), pick(DIGITS)]
  while (out.length < n) out.push(pick(all))
  for (let i = n - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out.join('')
}
