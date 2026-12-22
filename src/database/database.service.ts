import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Kysely, MysqlDialect, sql, type RawBuilder, type Transaction } from 'kysely'
import { createPool } from 'mysql2'
import { CONFIG, type AppConfig } from '../config/config'

type Db = Kysely<Record<string, never>>

@Injectable()
export class Database implements OnModuleDestroy {
  readonly db: Db
  private readonly tx = new AsyncLocalStorage<Transaction<Record<string, never>>>()

  constructor(@Inject(CONFIG) cfg: AppConfig) {
    const pool = createPool({
      host: cfg.db.host,
      port: cfg.db.port,
      user: cfg.db.user,
      password: cfg.db.password,
      database: cfg.db.database,
      connectionLimit: cfg.db.poolSize,
      allowPublicKeyRetrieval: cfg.db.allowPublicKeyRetrieval,
      timezone: 'Z',
      dateStrings: true,
      charset: 'UTF8MB4_0900_AI_CI',
      decimalNumbers: true,
      flags: ['-FOUND_ROWS'],
    })
    pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"))
    this.db = new Kysely({ dialect: new MysqlDialect({ pool }) })
  }

  conn(): Db {
    return this.tx.getStore() ?? this.db
  }

  withTx<T>(fn: () => Promise<T>): Promise<T> {
    if (this.tx.getStore()) return fn()
    return this.db.transaction().execute((trx) => this.tx.run(trx, fn))
  }

  async rows<T>(query: RawBuilder<T>): Promise<T[]> {
    return (await query.execute(this.conn())).rows
  }

  async one<T>(query: RawBuilder<T>): Promise<T | undefined> {
    return (await this.rows(query))[0]
  }

  async exec(query: RawBuilder<unknown>): Promise<number> {
    return Number((await query.execute(this.conn())).numAffectedRows ?? 0)
  }

  async ping(): Promise<void> {
    await sql`SELECT 1`.execute(this.db)
  }

  async onModuleDestroy() {
    await this.db.destroy()
  }
}

export function duplicateKey(err: unknown): string | undefined {
  const e = err as { errno?: number; message?: string }
  if (e?.errno !== 1062) return undefined
  const key = e.message?.match(/for key '([^']+)'/)?.[1] ?? ''
  return key.slice(key.lastIndexOf('.') + 1)
}

export const bool = (v: unknown) => v === 1 || v === true || v === '1'
