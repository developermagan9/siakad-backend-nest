import { Injectable, Logger } from '@nestjs/common'
import { sql } from 'kysely'
import { newId } from '../common/ids'
import { currentRequest } from '../common/request-context'
import { Database } from '../database/database.service'

export interface AuditEntry {
  actorId: string | null
  action: string
  entity: string
  entityId: string
  before?: unknown
  after?: unknown
}

const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v))
const opt = (s: string) => s || null

@Injectable()
export class AuditService {
  private readonly log = new Logger('audit')

  constructor(private readonly db: Database) {}

  async record(e: AuditEntry): Promise<void> {
    const ctx = currentRequest()
    await this.db.exec(sql`
      INSERT INTO audit_log (id, actor_id, action, entity, entity_id, before_json, after_json, ip_address, trace_id)
      VALUES (UUID_TO_BIN(${newId()}), UUID_TO_BIN(${e.actorId}), ${e.action}, ${e.entity}, ${opt(e.entityId)},
              ${json(e.before)}, ${json(e.after)}, ${opt(ctx.clientIp)}, ${opt(ctx.traceId)})`)
  }

  async tryRecord(e: AuditEntry): Promise<void> {
    try {
      await this.record(e)
    } catch (err) {
      this.log.warn(`failed to write audit log ${e.action}: ${(err as Error).message}`)
    }
  }
}
