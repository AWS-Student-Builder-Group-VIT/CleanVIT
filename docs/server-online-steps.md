# Putting the CleanVIT server online

These steps need someone's own accounts, so they can't be done from code alone.
Owner: Sohum, with Yash for the database. They take about 30 minutes.

The server is the Fastify one in `server/` (in `main`). It's the one the app is built for.

## 1. Database (Yash): Neon

1. Create a free Postgres database on neon.tech, region Singapore.
2. Copy the **direct** connection string, then in `server/`:
   ```powershell
   $env:DATABASE_URL = "<neon direct connection string>"
   pnpm db:deploy
   pnpm db:reset-demo
   ```
   The reset prints the host name before it wipes anything. Check that it's the Neon one.
3. Keep the `FIELD_ENCRYPTION_KEY` and `BLIND_INDEX_KEY` you used. The server must use the same two.

## 2. Google sign-in (Sohum): client ID

1. In console.cloud.google.com, create a project: **CleanVIT**.
2. Go to **APIs & Services → OAuth consent screen**, choose **External**, set the app name to CleanVIT and add your email.
3. Go to **Credentials → Create credentials → OAuth client ID → Web application**.
   Under **Authorised JavaScript origins**, add:
   - `https://cleanvit-six.vercel.app`
   - `http://localhost:5173`
4. Copy the client ID. It isn't secret. It goes in two places:
   - the server as `GOOGLE_WEB_CLIENT_ID`
   - the app (Vercel) as `VITE_GOOGLE_CLIENT_ID`

## 3. Server (Sohum): Render, using `server/Dockerfile`

1. On render.com, create a **New Web Service** from the GitHub repo.
   - Root directory: `server`
   - Runtime: Docker
   - Region: Singapore
2. Set these environment variables (see `server/.env.example` for the full list):

   | Name | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | Neon connection string |
   | `GOOGLE_WEB_CLIENT_ID` | from step 2 |
   | `ALLOWED_EMAIL_DOMAINS` | `vitstudent.ac.in` |
   | `CORS_ORIGINS` | `https://cleanvit-six.vercel.app` |
   | `COOKIE_SECURE` | `true` |
   | `FIELD_ENCRYPTION_KEY`, `BLIND_INDEX_KEY` | same as step 1.3 |

3. After it deploys, open `https://<your-service>.onrender.com/health`. It should answer.

## 4. Connect the app (Yashraj)

On Vercel, set these for the `cleanvit` project, then redeploy:

- `VITE_API_URL` = the Render address
- `VITE_GOOGLE_CLIENT_ID` = from step 2

Then test the whole flow: the student requests, the supervisor (`supA`) assigns, and the student confirms.

## Notes

- **Old root `vercel.json`:** the `vercel.json` at the repo root points to `server/src/index.js`, which doesn't exist. Delete it, or ignore it. The app is deployed from `client/`.
- **The `sohum` branch (Express rewrite):** it doesn't match the app. It has different endpoints, and no cancel, "couldn't clean" or time slots. Use `main`'s server unless the team decides otherwise.
