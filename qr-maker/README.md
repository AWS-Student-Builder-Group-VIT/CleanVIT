# CleanVIT allotment QR maker

A small separate website for the hostel office. The MH Director signs in, uploads
allotment letters (PDF), checks the details read out of them, and gets one QR code
per student to print or send. Students scan it in the CleanVIT app
(Profile → Scan allotment QR, or the first-time setup screen) or with the phone
camera, and their room is set and approved at once.

- The PDF is read in the browser (pdf.js); only name, reg no, VIT email, block and
  room are sent to the server.
- The server seals those details (AES-256-GCM, key derived from
  `FIELD_ENCRYPTION_KEY`), so a QR can't be read or edited without it. Nothing is
  stored until the student claims it.
- A code only works for the VIT email printed under it.

## Run locally

```
npm install
QR_DEV_API=http://127.0.0.1:3000 npm run dev   # /api goes to a local CleanVIT server
```

## Deploy (Vercel, its own project)

1. Deploy this folder as a new Vercel project (e.g. `cleanvit-qr`). `vercel.json`
   sends `/api/*` to `https://cleanvit-api.vercel.app`, so the sign-in cookie stays
   on this site.
2. Add this site's address to the server's `CORS_ORIGINS`, or sign-in is refused.
3. Optional build env: `VITE_APP_URL` (where scanned links open; default
   `https://cleanvit-real.vercel.app`).
