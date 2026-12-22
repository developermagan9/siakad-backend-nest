export interface FieldError {
  field: string
  message: string
}

export interface ProblemDetail {
  type: string
  title: string
  status: number
  detail?: string
  instance?: string
  code: string
  traceId?: string
  errors?: FieldError[]
}

const TYPE_BASE = 'https://siakad.example/errors/'

export function problemOf(
  status: number,
  code: string,
  title: string,
  detail?: string,
): ProblemDetail {
  const slug = code.trim().toLowerCase().replaceAll('_', '-') || 'internal-error'
  return { type: TYPE_BASE + slug, title, status, ...(detail ? { detail } : {}), code }
}

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly title: string,
    readonly detail: string,
    readonly fields: FieldError[] = [],
  ) {
    super(`${code}: ${detail}`)
  }

  withField(field: string, message: string) {
    return new AppError(this.status, this.code, this.title, this.detail, [
      ...this.fields,
      { field, message },
    ])
  }

  problem(): ProblemDetail {
    const p = problemOf(this.status, this.code, this.title, this.detail)
    return this.fields.length ? { ...p, errors: this.fields } : p
  }
}

export const badRequest = (code: string, detail: string) =>
  new AppError(400, code, 'Permintaan tidak valid', detail)
export const validationError = (fields: FieldError[]) =>
  new AppError(400, 'VALIDATION_ERROR', 'Validasi gagal', 'Periksa kembali isian Anda.', fields)
export const fieldInvalid = (field: string, message: string) =>
  validationError([{ field, message }])
export const unauthorized = (code: string, detail: string) =>
  new AppError(401, code, 'Tidak terautentikasi', detail)
export const forbidden = (code: string, detail: string) =>
  new AppError(403, code, 'Akses ditolak', detail)
export const notFound = (code: string, detail: string) =>
  new AppError(404, code, 'Data tidak ditemukan', detail)
export const conflict = (code: string, detail: string) =>
  new AppError(409, code, 'Konflik data', detail)
export const tooManyRequests = (code: string, detail: string) =>
  new AppError(429, code, 'Terlalu banyak permintaan', detail)
export const versionConflict = () =>
  conflict(
    'VERSION_CONFLICT',
    'Data sudah diubah oleh pengguna lain. Muat ulang halaman lalu coba lagi.',
  )
