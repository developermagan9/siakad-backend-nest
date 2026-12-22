export type DbTime = string

export function jsonTime(v: DbTime | Date): string {
  const iso = typeof v === 'string' ? `${v.replace(' ', 'T')}Z` : v.toISOString()
  return iso.replace(/\.(\d*?)0*Z$/, (_, frac: string) => (frac ? `.${frac}Z` : 'Z'))
}

export const jsonTimeOrNull = (v: DbTime | Date | null) => (v === null ? null : jsonTime(v))

export const toDate = (v: DbTime) => new Date(`${v.replace(' ', 'T')}Z`)

export const toDateOrNull = (v: DbTime | null) => (v === null ? null : toDate(v))
