import { Injectable } from '@nestjs/common'
import { sql, type RawBuilder } from 'kysely'
import { escapeLike, offset, orderBy, type PageParams } from '../common/pagination'
import { jsonTime, type DbTime } from '../common/time'
import { Database, duplicateKey } from '../database/database.service'
import type { RoomDto, RoomInput } from './rooms.schemas'

export const ROOM_SORT = {
  code: 'r.code',
  name: 'r.name',
  building: 'r.building',
  capacity: 'r.capacity',
}

export class RoomCodeTaken extends Error {}
export class RoomVersionConflict extends Error {}

type Raw = Omit<RoomDto, 'createdAt' | 'updatedAt'> & { created_at: DbTime; updated_at: DbTime }

const SELECT = sql.raw(`
  SELECT BIN_TO_UUID(r.id) AS id, r.code, r.name, r.building, r.floor, r.capacity, r.type, r.status,
         r.notes, r.created_at, r.updated_at, r.version
    FROM room r`)

const toDto = ({ created_at, updated_at, ...r }: Raw): RoomDto => ({
  ...r,
  createdAt: jsonTime(created_at),
  updatedAt: jsonTime(updated_at),
  version: Number(r.version),
})

export interface RoomRecord extends Omit<RoomInput, 'version' | 'notes' | 'floor'> {
  id: string
  floor: number | null
  notes: string | null
  actorId: string
  version: number
}

function mapDuplicate(err: unknown): never {
  if (duplicateKey(err) === 'uk_room_code') throw new RoomCodeTaken()
  throw err
}

@Injectable()
export class RoomsStorage {
  constructor(readonly db: Database) {}

  async list(p: PageParams, type: string, status: string, minCapacity: number) {
    const where: RawBuilder<unknown>[] = []
    if (p.q) {
      const like = `%${escapeLike(p.q)}%`
      where.push(sql`(r.code LIKE ${like} OR r.name LIKE ${like} OR r.building LIKE ${like})`)
    }
    if (type) where.push(sql`r.type = ${type}`)
    if (status) where.push(sql`r.status = ${status}`)
    if (minCapacity > 0) where.push(sql`r.capacity >= ${minCapacity}`)
    const whereSql = where.length ? sql` WHERE ${sql.join(where, sql` AND `)}` : sql``
    const total = Number(
      (await this.db.one(sql<{ n: number }>`SELECT COUNT(*) AS n FROM room r${whereSql}`))?.n ?? 0,
    )
    if (total === 0) return { items: [], total }
    const rows = await this.db.rows(
      sql<Raw>`${SELECT}${whereSql} ORDER BY ${sql.raw(orderBy(p))}, r.id LIMIT ${p.size} OFFSET ${offset(p)}`,
    )
    return { items: rows.map(toDto), total }
  }

  async get(id: string, lock = false) {
    const r = await this.db.one(
      sql<Raw>`${SELECT} WHERE r.id = UUID_TO_BIN(${id})${lock ? sql` FOR UPDATE` : sql``}`,
    )
    return r && toDto(r)
  }

  async insert(rec: RoomRecord) {
    await this.db
      .exec(
        sql`
        INSERT INTO room (id, code, name, building, floor, capacity, type, status, notes, created_by, updated_by)
        VALUES (UUID_TO_BIN(${rec.id}), ${rec.code}, ${rec.name}, ${rec.building}, ${rec.floor}, ${rec.capacity},
                ${rec.type}, ${rec.status}, ${rec.notes}, UUID_TO_BIN(${rec.actorId}), UUID_TO_BIN(${rec.actorId}))`,
      )
      .catch(mapDuplicate)
  }

  async update(rec: RoomRecord) {
    const n = await this.db
      .exec(
        sql`
        UPDATE room
           SET code = ${rec.code}, name = ${rec.name}, building = ${rec.building}, floor = ${rec.floor},
               capacity = ${rec.capacity}, type = ${rec.type}, status = ${rec.status}, notes = ${rec.notes},
               updated_by = UUID_TO_BIN(${rec.actorId}), version = version + 1
         WHERE id = UUID_TO_BIN(${rec.id}) AND version = ${rec.version}`,
      )
      .catch(mapDuplicate)
    if (n === 0) throw new RoomVersionConflict()
  }

  async delete(id: string) {
    await this.db.exec(sql`DELETE FROM room WHERE id = UUID_TO_BIN(${id})`)
  }
}
