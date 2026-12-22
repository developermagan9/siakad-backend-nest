import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AuditService } from '../audit/audit.service'
import { isId, newId } from '../common/ids'
import { newPage, type PageParams } from '../common/pagination'
import type { Principal } from '../common/principal'
import { conflict, fieldInvalid, notFound, versionConflict } from '../common/problem'
import { TYPES, type CreateRoomRequest, type RoomInput } from './rooms.schemas'
import { RoomCodeTaken, RoomsStorage, RoomVersionConflict, type RoomRecord } from './rooms.storage'

const roomNotFound = () => notFound('ROOM_NOT_FOUND', 'Ruang tidak ditemukan.')

function mapErr(err: unknown): never {
  if (err instanceof RoomCodeTaken) {
    throw conflict('ROOM_CODE_TAKEN', 'Kode ruang sudah dipakai.').withField(
      'code',
      'Kode ruang sudah dipakai.',
    )
  }
  if (err instanceof RoomVersionConflict) throw versionConflict()
  throw err
}

const snapshot = (r: Omit<RoomRecord, 'id' | 'actorId' | 'version'>) => ({
  code: r.code,
  name: r.name,
  building: r.building,
  floor: r.floor,
  capacity: r.capacity,
  type: r.type,
  status: r.status,
  notes: r.notes,
})

@Injectable()
export class RoomsService {
  constructor(
    private readonly storage: RoomsStorage,
    private readonly audit: AuditService,
  ) {}

  async list(p: PageParams, type: string, status: string, minCapacity: number) {
    if (type && !(TYPES as readonly string[]).includes(type)) {
      throw fieldInvalid('type', 'Tipe harus KELAS, LAB, AULA, atau SEMINAR.')
    }
    if (!['', 'ACTIVE', 'INACTIVE'].includes(status))
      throw fieldInvalid('status', 'Status harus ACTIVE atau INACTIVE.')
    if (minCapacity < 0 || minCapacity > 1000)
      throw fieldInvalid('minCapacity', 'Kapasitas minimal harus 0–1000.')
    const { items, total } = await this.storage.list(p, type, status, minCapacity)
    return newPage(items, p, total)
  }

  async get(id: string) {
    if (!isId(id)) throw roomNotFound()
    const r = await this.storage.get(id)
    if (!r) throw roomNotFound()
    return r
  }

  async create(actor: Principal, req: z.infer<typeof CreateRoomRequest>) {
    const rec = this.toRecord(newId(), { ...req, status: 'ACTIVE', version: 0 }, actor)
    await this.storage.db.withTx(async () => {
      await this.storage.insert(rec).catch(mapErr)
      await this.record(actor, 'ROOM_CREATED', rec.id, undefined, snapshot(rec))
    })
    return this.get(rec.id)
  }

  async update(actor: Principal, id: string, req: RoomInput) {
    const rec = this.toRecord(id, req, actor)
    await this.storage.db.withTx(async () => {
      const before = await this.lock(id)
      if (before.version !== rec.version) throw versionConflict()
      await this.storage.update(rec).catch(mapErr)
      await this.record(actor, 'ROOM_UPDATED', id, snapshot(before), snapshot(rec))
    })
    return this.get(id)
  }

  async delete(actor: Principal, id: string) {
    await this.storage.db.withTx(async () => {
      const before = await this.lock(id)
      await this.storage.delete(id)
      await this.record(actor, 'ROOM_DELETED', id, snapshot(before))
    })
  }

  private toRecord(id: string, req: RoomInput, actor: Principal): RoomRecord {
    return {
      id,
      code: req.code,
      name: req.name.trim(),
      building: req.building.trim(),
      floor: req.floor ?? null,
      capacity: req.capacity,
      type: req.type,
      status: req.status,
      notes: req.notes?.trim() || null,
      actorId: actor.userId,
      version: req.version,
    }
  }

  private async lock(id: string) {
    if (!isId(id)) throw roomNotFound()
    const r = await this.storage.get(id, true)
    if (!r) throw roomNotFound()
    return r
  }

  private record(actor: Principal, action: string, id: string, before?: unknown, after?: unknown) {
    return this.audit.record({
      actorId: actor.userId,
      action,
      entity: 'room',
      entityId: id,
      before,
      after,
    })
  }
}
