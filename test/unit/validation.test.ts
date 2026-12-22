import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { newId, isId } from '../../src/common/ids'
import { AppError, problemOf } from '../../src/common/problem'
import { parseWith, v } from '../../src/common/validation'

const schema = z.strictObject({
  name: v.str(5),
  kind: v.oneOf(['A', 'B']),
  date: v.date(),
  note: v.optStr(3),
})

const errorsOf = (input: unknown) => {
  try {
    parseWith(schema, input)
  } catch (e) {
    return (e as AppError).problem()
  }
  throw new Error('tidak gagal')
}

describe('parseWith', () => {
  it('menerima input valid', () => {
    expect(parseWith(schema, { name: 'ab', kind: 'A', date: '2026-02-28' })).toMatchObject({
      name: 'ab',
    })
  })

  it('pesan validasi sama dengan Go', () => {
    const p = errorsOf({ name: '', kind: 'C', date: '2026-02-30', note: 'abcd', extra: 1 })
    expect(p).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', title: 'Validasi gagal' })
    expect(p.errors).toEqual(
      expect.arrayContaining([
        { field: 'name', message: 'Wajib diisi.' },
        { field: 'kind', message: 'Harus salah satu dari: A, B.' },
        { field: 'date', message: 'Format tanggal harus YYYY-MM-DD.' },
        { field: 'note', message: 'Maksimal 3 karakter.' },
        { field: 'extra', message: 'Field tidak dikenal.' },
      ]),
    )
  })

  it('field hilang dan tipe salah', () => {
    expect(errorsOf({ name: 1, date: '2026-01-01' }).errors).toEqual(
      expect.arrayContaining([
        { field: 'name', message: 'Tipe data tidak sesuai.' },
        { field: 'kind', message: 'Wajib diisi.' },
      ]),
    )
    expect(errorsOf([]).errors).toEqual([{ field: '', message: 'Tipe data tidak sesuai.' }])
  })
})

describe('problem & id', () => {
  it('type memakai slug dari code', () => {
    expect(problemOf(404, 'USER_NOT_FOUND', 'x')).toEqual({
      type: 'https://siakad.example/errors/user-not-found',
      title: 'x',
      status: 404,
      code: 'USER_NOT_FOUND',
    })
  })

  it('UUIDv7 berurutan waktu', () => {
    const a = newId(1000)
    const b = newId(2000)
    expect(isId(a) && isId(b)).toBe(true)
    expect(a[14]).toBe('7')
    expect(a < b).toBe(true)
  })
})

describe('skema OpenAPI dari v', () => {
  it('tanpa minLength dan hanya satu pesan untuk isian kosong', () => {
    const s = z.strictObject({ code: v.pattern(/^[A-Z]+$/, 'Huruf kapital.'), day: v.date() })
    expect(z.toJSONSchema(s, { target: 'openapi-3.0' }).properties).toMatchObject({
      code: { type: 'string', pattern: '^[A-Z]+$' },
      day: { type: 'string', format: 'date' },
    })
    try {
      parseWith(s, { code: '', day: '' })
    } catch (e) {
      expect((e as AppError).fields).toEqual([
        { field: 'code', message: 'Wajib diisi.' },
        { field: 'day', message: 'Wajib diisi.' },
      ])
    }
    expect.assertions(2)
  })
})
