import { z } from 'zod'
import { isId } from './ids'
import { fieldInvalid, validationError, type FieldError } from './problem'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const patterns = {
  username: [
    /^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$/,
    '3–100 karakter: huruf, angka, titik, garis bawah, atau tanda hubung; diawali huruf/angka.',
  ],
  roleCode: [
    /^[A-Z][A-Z0-9_]{1,49}$/,
    'Huruf kapital, angka, dan garis bawah; diawali huruf (contoh: ADMIN_PRODI).',
  ],
  unitCode: [
    /^[A-Z0-9][A-Z0-9_-]{0,19}$/,
    'Huruf kapital, angka, garis bawah, atau tanda hubung; maksimal 20 karakter (contoh: FST).',
  ],
  digits: [/^[0-9]+$/, 'Hanya boleh angka.'],
  nim: [/^[A-Za-z0-9]{3,20}$/, '3–20 karakter huruf atau angka.'],
} as const satisfies Record<string, readonly [RegExp, string]>

const filled = { message: 'Wajib diisi.', abort: true }
const nonEmpty = (s: string) => s.length > 0
const text = () => z.string({ error: required }).refine(nonEmpty, filled)

const required = (issue: { input: unknown }) =>
  issue.input === undefined || issue.input === null ? 'Wajib diisi.' : 'Tipe data tidak sesuai.'

export const v = {
  str: (max: number) => text().max(max, `Maksimal ${max} karakter.`),
  optStr: (max: number) =>
    z.string({ error: 'Tipe data tidak sesuai.' }).max(max, `Maksimal ${max} karakter.`).nullish(),
  pattern: (re: RegExp, message: string) => text().regex(re, message),
  named: (p: keyof typeof patterns) => text().regex(patterns[p][0], patterns[p][1]),
  email: (max: number) =>
    z
      .string({ error: 'Tipe data tidak sesuai.' })
      .refine((s) => s === '' || EMAIL.test(s), 'Format email tidak valid.')
      .max(max, `Maksimal ${max} karakter.`)
      .meta({ format: 'email' })
      .nullish(),
  list: <T extends z.ZodType>(item: T, max: number) =>
    z.array(item, { error: required }).max(max, `Maksimal ${max} item.`),
  id: () =>
    text()
      .refine((s) => isId(s), 'ID tidak valid.')
      .meta({ format: 'uuid' }),
  optId: () =>
    z
      .string({ error: 'Tipe data tidak sesuai.' })
      .refine((s) => s === '' || isId(s), 'ID tidak valid.')
      .meta({ format: 'uuid' })
      .nullish(),
  optNamed: (p: keyof typeof patterns, max: number) =>
    z
      .string({ error: 'Tipe data tidak sesuai.' })
      .refine((s) => s === '' || patterns[p][0].test(s), patterns[p][1])
      .max(max, `Maksimal ${max} karakter.`)
      .meta({ pattern: patterns[p][0].source })
      .nullish(),
  optDate: () =>
    z
      .string({ error: 'Tipe data tidak sesuai.' })
      .refine(
        (s) => s === '' || (/^\d{4}-\d{2}-\d{2}$/.test(s) && isRealDate(s)),
        'Format tanggal harus YYYY-MM-DD.',
      )
      .meta({ format: 'date' })
      .nullish(),
  idItem: () =>
    z.string({ error: 'Tipe data tidak sesuai.' }).refine((s) => isId(s), 'ID tidak valid.'),
  item: (max: number) =>
    z
      .string({ error: 'Tipe data tidak sesuai.' })
      .refine(nonEmpty, filled)
      .refine((s) => s.length <= max, `Maksimal ${max} karakter.`),
  int: (min: number, max: number) =>
    z
      .number({ error: required })
      .int('Tipe data tidak sesuai.')
      .min(min, `Minimal ${min}.`)
      .max(max, `Maksimal ${max}.`),
  oneOf: <T extends readonly [string, ...string[]]>(values: T) =>
    z.enum(values, {
      error: (issue) =>
        issue.input === undefined || issue.input === null || issue.input === ''
          ? 'Wajib diisi.'
          : `Harus salah satu dari: ${values.join(', ')}.`,
    }),
  date: () =>
    text()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD.')
      .refine(isRealDate, 'Format tanggal harus YYYY-MM-DD.')
      .meta({ format: 'date' }),
  optInt: (min: number, max: number) =>
    z
      .number({ error: 'Tipe data tidak sesuai.' })
      .int('Tipe data tidak sesuai.')
      .min(min, `Minimal ${min}.`)
      .max(max, `Maksimal ${max}.`)
      .nullish(),
  version: () => z.number({ error: required }).int('Tipe data tidak sesuai.'),
}

function isRealDate(s: string) {
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s)
}

export function parseWith<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  const fields: FieldError[] = []
  for (const issue of result.error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        fields.push({ field: fieldPath([...issue.path, key]), message: 'Field tidak dikenal.' })
      }
      continue
    }
    fields.push({ field: fieldPath(issue.path), message: issue.message })
  }
  if (fields.length === 1 && fields[0]!.field === '') {
    throw fieldInvalid('', 'Tipe data tidak sesuai.')
  }
  throw validationError(fields)
}

const fieldPath = (path: PropertyKey[]) =>
  path.reduce<string>(
    (out, k) => (typeof k === 'number' ? `${out}[${k}]` : out ? `${out}.${String(k)}` : String(k)),
    '',
  )
