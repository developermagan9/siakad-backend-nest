# siakad-backend-nest

Backend API SIAKAD Universitas Sanata Dharma dalam NestJS. Port dari `siakad-backend` (Go) dengan
kontrak API yang sama persis: endpoint, bentuk JSON, kode error RFC 7807, dan OpenAPI
(`/v3/api-docs`). Frontend tidak perlu diubah; skema database tetap dikelola `siakad-migrations`.

## Teknologi

NestJS 12 (Express), TypeScript, Kysely + mysql2 (SQL mentah, tanpa ORM), Zod (validasi dan
OpenAPI), argon2id (kompatibel dengan hash dari backend Go), JWT HS256, ioredis, nodemailer,
Vitest.

## Menjalankan

```bash
pnpm install
pnpm dev                      # http://localhost:8080, memakai MySQL dari siakad-backend/docker
SIAKAD_PROFILE=local pnpm dev # dengan Redis (rate limit) dan Mailpit (email)
```

Konfigurasi lewat variabel lingkungan, lihat `.env.example`. Nilai bawaannya sama dengan
`config.yaml` backend Go, jadi kedua backend bisa bergantian memakai database yang sama.

Membuat Super Admin pertama:

```bash
pnpm build
SIAKAD_ADMIN_PASSWORD='...' pnpm admin create-superadmin --username superadmin --full-name "Super Admin"
```

Dokumentasi API: `http://localhost:8080/swagger-ui.html`.

## Tes

```bash
pnpm test                                  # unit + kontrak OpenAPI
SIAKAD_INTEGRATION=1 pnpm test:integration # butuh database siakad_test (siakad-migrations/dev/local-setup.sh)
pnpm lint && pnpm typecheck && pnpm format:check
```

`test/contract/go-openapi.json` adalah snapshot OpenAPI backend Go. Uji kontrak gagal bila satu
operasi atau skema saja berbeda. Perbarui snapshot hanya bila kontraknya memang sengaja diubah.

## Struktur

```
src/
  common/      error RFC 7807, validasi, paginasi, metadata rute, middleware
  config/      konfigurasi dari env
  database/    koneksi MySQL dan transaksi (AsyncLocalStorage)
  openapi/     pembuat /v3/api-docs dari metadata @Route dan skema Zod
  auth/        login, refresh token, sesi, kata sandi, guard
  users/ roles/ academic/ rooms/ academic-terms/
```

Setiap modul: `*.schemas.ts` (Zod), `*.storage.ts` (SQL), `*.service.ts` (aturan bisnis),
`*.controller.ts` (HTTP). Izin dicek oleh `AuthGuard` berdasarkan `access` di `@Route`.
