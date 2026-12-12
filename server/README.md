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

## Hosting on Vercel

The live server runs on Vercel as **cleanvit-api.vercel.app** (region `syd1`, next to
the Neon database in Sydney). Render's free plan slept after 15 idle minutes and took
30–60 s to wake; Vercel answers a cold request in about half a second.

How it works:

- `api/index.js` is the Vercel function. `vercel.json` sends every path to it.
- It re-exports `src/vercel.ts`, which builds the Fastify app once per warm copy and
  hands each request to it. `src/server.ts` is still the entry point for Render/Docker.
- There is no always-on process for the 15-minute auto-close timer, so `src/vercel.ts`
  runs the auto-close check at most every 15 minutes, just before a request. The
  GitHub workflow `.github/workflows/keep-server-awake.yml` pings every 10 minutes,
  so it still runs when nobody is using the app.
- The website (`client/vercel.json`) forwards `/api/*` to cleanvit-api.vercel.app, so
  the session cookie stays on the website's own address.

Deploying: from `server/`, run `vercel deploy --prod` (project `cleanvit-api`). Vercel
runs `pnpm prisma generate && pnpm build`. Settings are in the Vercel project's
Environment Variables (same names as `.env.example`; production needs
`NODE_ENV=production`, `COOKIE_SECURE=true`, `DEV_LOGIN_ENABLED=false`, and
`CORS_ORIGINS=https://cleanvit-real.vercel.app`). `DATABASE_URL` must be Neon's
**pooled** address (host contains `-pooler`).

Database migrations are not run by the Vercel build. Run `pnpm db:deploy` yourself
when the schema changes.

Rollback: Render (`cleanvit.onrender.com`) is still running. Point the `/api` rewrite
in `client/vercel.json` back to it and redeploy the website.
