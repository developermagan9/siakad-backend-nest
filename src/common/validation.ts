import { z } from 'zod'
import { fieldInvalid, validationError, type FieldError } from './problem'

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
        fields.push({ field: [...issue.path, key].join('.'), message: 'Field tidak dikenal.' })
      }
      continue
    }
    fields.push({ field: issue.path.join('.'), message: issue.message })
  }
  if (fields.length === 1 && fields[0]!.field === '') {
    throw fieldInvalid('', 'Tipe data tidak sesuai.')
  }
  throw validationError(fields)
}
