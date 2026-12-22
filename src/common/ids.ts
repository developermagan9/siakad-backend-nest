import { randomBytes } from 'node:crypto'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function newId(now = Date.now()): string {
  const b = randomBytes(16)
  let ts = BigInt(now)
  for (let i = 5; i >= 0; i--) {
    b[i] = Number(ts & 0xffn)
    ts >>= 8n
  }
  b[6] = (b[6]! & 0x0f) | 0x70
  b[8] = (b[8]! & 0x3f) | 0x80
  const h = b.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export const isId = (s: string | undefined): s is string => !!s && UUID.test(s)
