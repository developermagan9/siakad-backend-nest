import { describe, expect, it } from 'vitest'
import {
  escapeLike,
  MAX_SIZE,
  newPage,
  offset,
  orderBy,
  parsePage,
} from '../../src/common/pagination'
import { AppError } from '../../src/common/problem'

const sortable = { fullName: 'u.full_name' }

describe('parsePage', () => {
  it('membaca halaman, ukuran, urutan, dan kata kunci', () => {
    const p = parsePage(
      { page: '2', size: '500', sort: 'fullName,desc', q: ' ani ' },
      sortable,
      'fullName,asc',
    )
    expect(p).toMatchObject({ page: 2, size: MAX_SIZE, q: 'ani' })
    expect(orderBy(p)).toBe('u.full_name DESC')
    expect(offset(p)).toBe(200)
  })

  it('memakai urutan bawaan', () => {
    expect(orderBy(parsePage({}, sortable, 'fullName,asc'))).toBe('u.full_name ASC')
  })

  it.each([
    { page: '-1' },
    { size: '0' },
    { sort: 'password,asc' },
    { sort: 'fullName,up' },
    { sort: 'constructor' },
  ])('menolak %o', (query) => {
    expect(() => parsePage(query, sortable, 'fullName,asc')).toThrow(AppError)
  })

  it('menghitung total halaman dan escape LIKE', () => {
    const page = newPage([], { page: 0, size: 20, sortColumn: '', sortDesc: false, q: '' }, 41)
    expect(page).toEqual({ items: [], page: 0, size: 20, totalItems: 41, totalPages: 3 })
    expect(escapeLike('50%_a\\b')).toBe('50\\%\\_a\\\\b')
  })
})
