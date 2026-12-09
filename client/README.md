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

Create `client/.env`:

```
VITE_API_URL=http://localhost:4000
VITE_VIT_EMAIL_DOMAIN=vitstudent.ac.in
```

With `VITE_API_URL` set, the app calls the Express API instead of the mock. The calls are in `src/lib/api/http.ts` and the shapes in `src/lib/types.ts`. Both follow the API list from the plan:

| Call | Used for |
|---|---|
| `POST /auth/google` `{ credential }` → Session | Student login |
| `POST /auth/supervisor` `{ username, password }` → Session | Supervisor login |
| `GET /me` → Session, `PUT /me` `{ blockId, roomNo }` → Student | Session check, block and room |
| `GET /blocks` | Block list |
| `POST /requests` `{ areas, note, freeTime }`, `GET /requests/mine`, `GET /requests/:id` | Student requests |
| `POST /requests/:id/confirm` | Student marks Done |
| `GET /supervisor/requests?status=`, `POST /supervisor/requests/:id/assign` | Supervisor list and Assigned |
| `GET` / `POST /requests/:id/feedback` `{ message }` | Feedback thread |

`freeTime` is when the student will be in the room: `{ "date": "2026-12-10", "from": "14:00", "to": "16:00" }` (local date, 24-hour times), or `null` for anytime. The backend should reject an end time before the start, or a slot that has already ended, and return it on every request. Database (Yash): add `free_date`, `free_from`, `free_to` columns to `requests`, all nullable.

Errors should return `{ "message": "..." }` with a 4xx status; the app shows the message to the user.

## Build and PWA

`npm run build` outputs `dist/` with a service worker and manifest. The app installs from the browser (Chrome/Edge/Android) or Share → Add to Home Screen (iPhone). Installing needs HTTPS, or localhost.

Icons come from `public/logo.png` (the broom mark). The full logo is `public/logo-full.svg`; PNG copies for sharing are in `docs/brand/`.

## Structure

```
src/
  lib/api/        mock.ts (demo backend), http.ts (real backend), seed.ts
  lib/            types, auth, react-query hooks, PWA install prompt
  components/     ui kit, status tracker, feedback thread, layouts
  pages/          Login, student/*, supervisor/*
```
