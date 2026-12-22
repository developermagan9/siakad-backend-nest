import type { Redis } from 'ioredis'

export interface Rule {
  name: string
  max: number
  windowMs: number
}

export const RATE_LIMITER = Symbol('RATE_LIMITER')

export interface Counter {
  blocked(rule: Rule, key: string): Promise<boolean>
  hit(rule: Rule, key: string): Promise<void>
  reset(rule: Rule, key: string): Promise<void>
}

export class MemoryCounter implements Counter {
  private readonly entries = new Map<string, { count: number; resetAt: number }>()
  private lastSweep = 0

  constructor(private readonly now: () => number = Date.now) {}

  private key = (rule: Rule, key: string) => `${rule.name}|${key.toLowerCase()}`

  async blocked(rule: Rule, key: string) {
    if (rule.max <= 0 || !key) return false
    const e = this.entries.get(this.key(rule, key))
    if (!e || this.now() >= e.resetAt) return false
    return e.count >= rule.max
  }

  async hit(rule: Rule, key: string) {
    if (rule.max <= 0 || !key) return
    const now = this.now()
    this.sweep(now)
    const k = this.key(rule, key)
    const e = this.entries.get(k)
    if (!e || now >= e.resetAt) this.entries.set(k, { count: 1, resetAt: now + rule.windowMs })
    else e.count++
  }

  async reset(rule: Rule, key: string) {
    this.entries.delete(this.key(rule, key))
  }

  private sweep(now: number) {
    if (now - this.lastSweep < 60_000) return
    this.lastSweep = now
    for (const [k, e] of this.entries) if (now >= e.resetAt) this.entries.delete(k)
  }
}

export class RedisCounter implements Counter {
  constructor(private readonly client: Redis) {}

  private key = (rule: Rule, key: string) => `siakad:ratelimit:${rule.name}:${key.toLowerCase()}`

  async blocked(rule: Rule, key: string) {
    if (rule.max <= 0 || !key) return false
    const n = await this.client.get(this.key(rule, key))
    return n !== null && Number(n) >= rule.max
  }

  async hit(rule: Rule, key: string) {
    if (rule.max <= 0 || !key) return
    const k = this.key(rule, key)
    const res = await this.client.multi().incr(k).pexpire(k, rule.windowMs, 'NX').exec()
    const failed = res?.find(([err]) => err)
    if (failed) throw failed[0]
  }

  async reset(rule: Rule, key: string) {
    await this.client.del(this.key(rule, key))
  }
}
