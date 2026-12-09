# CleanVIT Backend

REST API and PostgreSQL backend for the VIT Men's Hostel Room Cleaning Management System.

## Prerequisites

- Node.js 20+
- pnpm 10+
- Docker & Docker Compose (PostgreSQL 16)

## Quick Start

1. **Start PostgreSQL (dev + test databases):**
   ```bash
   docker compose up -d db
   ```

2. **Install dependencies & configure environment:**
   ```bash
   pnpm install --dangerously-allow-all-builds
   cp .env.example .env
   ```
   Generate 32-byte base64 keys for `FIELD_ENCRYPTION_KEY` and `BLIND_INDEX_KEY`:
   ```bash
   openssl rand -base64 32
   ```

3. **Run migrations and seed dev data:**
   ```bash
   pnpm db:deploy
   pnpm db:seed
   ```

4. **Start the development server:**
   ```bash
   pnpm dev
   ```
   - API docs (Swagger UI): `http://localhost:3000/docs`
   - OpenAPI JSON: `http://localhost:3000/openapi.json`
   - Health check: `http://localhost:3000/health`

## Scripts

- `pnpm dev` — start API in watch mode
- `pnpm build` — compile TypeScript to `dist/`
- `pnpm start` — run compiled production server
- `pnpm test` — run Vitest test suite
- `pnpm lint` — run ESLint
- `pnpm db:migrate` — create/apply dev migrations
- `pnpm db:deploy` — apply committed migrations
- `pnpm db:seed` — seed dev blocks, rooms, staff, and sample students/requests
- `pnpm openapi:export` — regenerate `openapi.json`
- `tsx scripts/import-rooms.ts <csv>` — bulk import rooms from CSV (`block,number`)
- `tsx scripts/import-students.ts <csv>` — bulk import verified students from CSV (`regNo,email,name,block,room`)
- `bash scripts/smoke.sh` — end-to-end curl smoke test against a running dev server

## Environment Variables

See `.env.example` for the full list of Zod-validated environment variables.
In `NODE_ENV=production`, the server refuses to boot if:
- `COOKIE_SECURE` is not `true`
- `DEV_LOGIN_ENABLED` is `true`
- `FIELD_ENCRYPTION_KEY` or `BLIND_INDEX_KEY` is missing or not 32 base64 bytes
- `GOOGLE_WEB_CLIENT_ID` or `GOOGLE_ANDROID_CLIENT_ID` is empty

## Security & Production Notes

- **Database TLS & Encryption:** Use a managed PostgreSQL 16 instance with disk encryption and encrypted automated backups enabled. Append `?sslmode=require` to `DATABASE_URL` in production.
- **PII Protection:** Student emails and registration numbers are encrypted at rest with AES-256-GCM (`v1:` key version prefix) and indexed via HMAC-SHA256 blind indexes.
- **Passwords & Sessions:** Staff passwords use `argon2id` (19456 KiB, timeCost 2, parallelism 1). Session tokens are 32 random bytes stored only as SHA-256 hashes.
- **Transport & CSRF:** Terminate TLS at the load balancer (`trustProxy: true`, HSTS enabled in production). Cookie-authenticated mutations require `Content-Type: application/json` and a matching `Origin` in `CORS_ORIGINS`.
