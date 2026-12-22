import { validationError, type FieldError } from '../common/problem'
import type { KrsStatusValue, SemesterValue } from './academic-terms.schemas'

const SEMESTER_LABEL: Record<SemesterValue, string> = {
  GANJIL: 'Ganjil',
  GENAP: 'Genap',
  PENDEK: 'Pendek',
}

export const academicYearLabel = (startYear: number) => `${startYear}/${startYear + 1}`
export const termName = (s: SemesterValue, startYear: number) =>
  `${SEMESTER_LABEL[s] ?? s} ${academicYearLabel(startYear)}`

export function validateDates(
  start: string,
  end: string,
  krsStart: string | null,
  krsEnd: string | null,
) {
  const fields: FieldError[] = []
  const add = (field: string, message: string) => fields.push({ field, message })
  if (end <= start) add('endDate', 'Tanggal selesai harus setelah tanggal mulai.')
  if (krsStart === null && krsEnd !== null)
    add('krsStartDate', 'Isi tanggal buka KRS, atau kosongkan keduanya.')
  else if (krsStart !== null && krsEnd === null)
    add('krsEndDate', 'Isi tanggal tutup KRS, atau kosongkan keduanya.')
  else if (krsStart !== null && krsEnd !== null) {
    if (krsEnd < krsStart) add('krsEndDate', 'Tanggal tutup KRS tidak boleh sebelum tanggal buka.')
    else if (krsEnd > end)
      add('krsEndDate', 'KRS harus ditutup paling lambat pada tanggal selesai periode.')
  }
  if (fields.length) throw validationError(fields)
}

export function krsStatus(
  krsStart: string | null,
  krsEnd: string | null,
  today: string,
): KrsStatusValue {
  if (krsStart === null || krsEnd === null) return 'NOT_SCHEDULED'
  if (today < krsStart) return 'UPCOMING'
  if (today > krsEnd) return 'CLOSED'
  return 'OPEN'
}

export const emptyToNull = (s: string | null | undefined) => (s ? s : null)

export const localDate = (now: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
