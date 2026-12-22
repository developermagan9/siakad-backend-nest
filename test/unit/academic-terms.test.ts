import { describe, expect, it } from 'vitest'
import {
  emptyToNull,
  krsStatus,
  localDate,
  termName,
  validateDates,
} from '../../src/academic-terms/rules'
import type { AppError } from '../../src/common/problem'

describe('validateDates', () => {
  it.each([
    ['valid tanpa KRS', '2026-09-01', '2027-01-31', null, null, ''],
    ['valid dengan KRS', '2026-09-01', '2027-01-31', '2026-08-15', '2026-08-31', ''],
    ['KRS satu hari', '2026-09-01', '2027-01-31', '2026-08-20', '2026-08-20', ''],
    ['KRS tutup di hari terakhir', '2026-09-01', '2027-01-31', '2027-01-01', '2027-01-31', ''],
    ['selesai sama dengan mulai', '2026-09-01', '2026-09-01', null, null, 'endDate'],
    ['selesai sebelum mulai', '2026-09-01', '2026-08-01', null, null, 'endDate'],
    ['hanya tanggal tutup KRS', '2026-09-01', '2027-01-31', null, '2026-08-31', 'krsStartDate'],
    ['hanya tanggal buka KRS', '2026-09-01', '2027-01-31', '2026-08-15', null, 'krsEndDate'],
    [
      'KRS tutup sebelum buka',
      '2026-09-01',
      '2027-01-31',
      '2026-08-31',
      '2026-08-15',
      'krsEndDate',
    ],
    [
      'KRS tutup setelah periode',
      '2026-09-01',
      '2027-01-31',
      '2026-08-15',
      '2027-02-01',
      'krsEndDate',
    ],
  ])('%s', (_, start, end, krsStart, krsEnd, field) => {
    if (!field) return expect(() => validateDates(start, end, krsStart, krsEnd)).not.toThrow()
    try {
      validateDates(start, end, krsStart, krsEnd)
      throw new Error('tidak gagal')
    } catch (err) {
      expect((err as AppError).code).toBe('VALIDATION_ERROR')
      expect((err as AppError).fields.map((f) => f.field)).toContain(field)
    }
  })
})

describe('krsStatus', () => {
  it.each([
    ['2026-08-14', 'UPCOMING'],
    ['2026-08-15', 'OPEN'],
    ['2026-08-20', 'OPEN'],
    ['2026-08-31', 'OPEN'],
    ['2026-09-01', 'CLOSED'],
  ])('%s → %s', (today, want) => {
    expect(krsStatus('2026-08-15', '2026-08-31', today)).toBe(want)
  })

  it('tanpa jadwal KRS', () => {
    expect(krsStatus(null, null, '2026-08-20')).toBe('NOT_SCHEDULED')
  })
})

describe('label periode', () => {
  it('nama dan tanggal lokal', () => {
    expect(termName('GANJIL', 2026)).toBe('Ganjil 2026/2027')
    expect(termName('PENDEK', 2025)).toBe('Pendek 2025/2026')
    expect(emptyToNull('')).toBeNull()
    expect(emptyToNull('2026-08-15')).toBe('2026-08-15')
    expect(localDate(new Date('2026-12-31T18:00:00Z'), 'Asia/Jakarta')).toBe('2027-01-01')
  })
})
