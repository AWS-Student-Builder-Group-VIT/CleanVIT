# Database (`server/prisma/`)

PostgreSQL 16 + Prisma. Owner: Yash.

| File | What it is |
|---|---|
| `schema.prisma` | Tables and relations |
| `migrations/` | SQL that creates the tables (never edit a merged migration) |
| `demoData.ts` | The sample data: 3 blocks, 150 rooms, 10 students, 10 requests, feedback |
| `seed.ts` | `pnpm db:seed` - adds the sample data (safe to run twice) |
| `reset-demo.ts` | `pnpm db:reset-demo` - wipes everything, then adds the sample data again |
| `check-isolation.ts` | `pnpm db:check-isolation` - proves one block cannot see another block's data |

## Commands (run inside `server/`)

```powershell
pnpm db:deploy           # create the tables (first time, or after pulling a migration)
pnpm db:reset-demo       # put the demo data back to a clean state (about 2 seconds)
pnpm db:check-isolation  # 36 checks; must end with "0 failed"
```

`db:reset-demo` and `db:check-isolation` refuse to run when `NODE_ENV=production`.
`db:reset-demo` deletes **all** rows in whichever database `DATABASE_URL` points to, and
prints the host name first so you can see which one it is.

## Demo logins

| Who | Login |
|---|---|
| Admin | `admin` / `AdminDevPass123!` |
| Supervisors | `supA`, `supB`, `supC` / `SupDevPass123!` |
| Students | `aarav.2024@vitstudent.ac.in` (Block A 101), `kabir.2024@...` (Block B 101), `ishaan.2024@...` (Block C 101), and 7 more |

## Using the online (Neon) database

1. Put the Neon **direct** connection string in `server/.env` as `DATABASE_URL`.
2. Use the **same** `FIELD_ENCRYPTION_KEY` and `BLIND_INDEX_KEY` as whoever ran the reset.
   Student emails are encrypted with them, so different keys mean students cannot be found.
3. Keep `TEST_DATABASE_URL` pointing at the local Docker database. The test suite empties its
   database on every run.