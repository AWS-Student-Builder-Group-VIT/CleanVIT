# CleanVIT client

React + TypeScript + Vite PWA for requesting and tracking hostel room cleaning. Warm coral design.

## Run it

```powershell
cd client
npm install
npm run dev
```

Open http://localhost:5173. Without a backend it runs in **demo mode**: a fake API in the browser's localStorage, with sample requests in A-block. Demo supervisor accounts are in `src/lib/api/seed.ts`. Profile → "Reset demo data" restores the samples.

Tip for demos: open a student in one tab and a supervisor in another. Each tab keeps its own login, and changes show up in the other tab straight away.

## Connect the real backend

The app talks to the Fastify backend in `/server` (Sohum). Run the server, then create `client/.env`:

```
VITE_API_URL=http://localhost:3000
VITE_VIT_EMAIL_DOMAIN=vitstudent.ac.in
# Student Google sign-in: same value as the server's GOOGLE_WEB_CLIENT_ID
VITE_GOOGLE_CLIENT_ID=
# Local testing only: sign in as a seeded student by email (server needs DEV_LOGIN_ENABLED=true)
VITE_DEV_LOGIN=true
```

The server's `CORS_ORIGINS` must include the app's address (`http://localhost:5173` in dev). Web sign-in uses the server's httpOnly session cookie, so every call sends `credentials: 'include'`. For Google sign-in, add the app's address as an authorised JavaScript origin on the Google Cloud OAuth client.

All calls are in `src/lib/api/http.ts`, matched to `server/openapi.json`:

| Call | Used for |
|---|---|
| `POST /auth/google` `{ idToken, client: "web" }`, `POST /dev/login` `{ email }` | Student login (Google, or seeded student locally) |
| `POST /auth/staff/login` `{ username, password }`, `POST /auth/logout` | Supervisor login, sign out |
| `GET /me`, `PUT /me/profile` `{ roomId }`, `POST /me/room-change` | Session, set room, change an approved room |
| `GET /blocks`, `GET /blocks/:id/rooms` | Block list; the typed room number is matched to a room id |
| `POST /requests` `{ note, preferredTime }`, `GET /requests`, `GET /requests/:id` | Student requests |
| `POST /requests/:id/confirm`, `POST /requests/:id/cancel` | Student marks done, or cancels while pending |
| `GET /supervisor/requests`, `GET /supervisor/requests/:id` | Supervisor list and detail |
| `POST /supervisor/requests/:id/assign`, `POST /supervisor/requests/:id/could-not-complete` `{ reason }` | Assigned, or "couldn't clean it" |
| `GET` / `POST /requests/:id/feedback` `{ body }` | Feedback thread |

Statuses map as `CLEANING_DONE` → Done, `COULD_NOT_COMPLETE` → "Couldn't clean", `CANCELLED`, `UNCONFIRMED` → "Not confirmed". The supervisor's **Closed** tab lists all of these.

**Gaps in the backend for now** (the app works around them):

- **Cleaning areas and free-until time.** There is no field for them, so the app writes a first line into the note, for example `Cleaning: Full room, Washroom (left wing) | free until 16:00`, and reads it back. The free-from time goes in `preferredTime`. Proper `areas` and `preferredUntil` fields would remove this.
- **Student names.** Request rows have no student name, so supervisors see "Room 223".
- **Room approval.** If `AUTO_APPROVE_MANUAL_PROFILES=false`, students see "Room waiting for approval" until an admin approves.

Errors come back as `{ "error": { "code", "message" } }`; the app shows friendlier words for the common codes.

## Build and PWA

`npm run build` outputs `dist/` with a service worker and manifest. The app installs from the browser (Chrome/Edge/Android) or Share → Add to Home Screen (iPhone). Installing needs HTTPS, or localhost.

Icons come from `public/logo.png` (the broom mark). The login logo is `public/logo-full.png`.

## Structure

```
src/
  lib/api/        mock.ts (demo backend), http.ts (real backend), seed.ts
  lib/            types, auth, react-query hooks, PWA install prompt
  components/     ui kit, status tracker, feedback thread, layouts
  pages/          Login, student/*, supervisor/*
```
