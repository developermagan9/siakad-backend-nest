import { fieldInvalid } from './problem'

export const DEFAULT_SIZE = 20
export const MAX_SIZE = 100

export interface PageParams {
  page: number
  size: number
  sortColumn: string
  sortDesc: boolean
  q: string
}

export interface Page<T> {
  items: T[]
  page: number
  size: number
  totalItems: number
  totalPages: number
}

type Query = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) ? String(v[0] ?? '') : '')

export function parsePage(
  query: Query,
  sortable: Record<string, string>,
  defaultSort: string,
): PageParams {
  const p: PageParams = {
    page: 0,
    size: DEFAULT_SIZE,
    sortColumn: '',
    sortDesc: false,
    q: str(query.q).trim(),
  }
  const rawPage = str(query.page)
  if (rawPage !== '') {
    const n = Number(rawPage)
    if (!Number.isInteger(n) || n < 0) throw fieldInvalid('page', 'Nomor halaman tidak valid.')
    p.page = n
  }
  const rawSize = str(query.size)
  if (rawSize !== '') {
    const n = Number(rawSize)
    if (!Number.isInteger(n) || n < 1) throw fieldInvalid('size', 'Ukuran halaman tidak valid.')
    p.size = Math.min(n, MAX_SIZE)
  }
  if ([...p.q].length > 100) throw fieldInvalid('q', 'Kata kunci pencarian maksimal 100 karakter.')

  const sort = str(query.sort) || defaultSort
  const cut = sort.indexOf(',')
  const field = cut < 0 ? sort : sort.slice(0, cut)
  const dir = cut < 0 ? '' : sort.slice(cut + 1)
  const column = Object.hasOwn(sortable, field) ? sortable[field] : undefined
  if (!column) throw fieldInvalid('sort', 'Kolom pengurutan tidak didukung.')
  if (dir.toLowerCase() === 'desc') p.sortDesc = true
  else if (dir !== '' && dir.toLowerCase() !== 'asc') {
    throw fieldInvalid('sort', 'Arah pengurutan harus asc atau desc.')
  }
  p.sortColumn = column
  return p
}

export const orderBy = (p: PageParams) => `${p.sortColumn} ${p.sortDesc ? 'DESC' : 'ASC'}`
export const offset = (p: PageParams) => p.page * p.size

export function newPage<T>(items: T[], p: PageParams, total: number): Page<T> {
  return {
    items,
    page: p.page,
    size: p.size,
    totalItems: total,
    totalPages: total > 0 ? Math.ceil(total / p.size) : 0,
  }
}

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)
export const queryString = str
