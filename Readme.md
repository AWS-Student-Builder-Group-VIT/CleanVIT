# CleanVIT

**Your room, sorted.** Hostel room cleaning requests for VIT, without the WhatsApp threads.

**Live app: https://cleanvit-real.vercel.app**

In partnership with **AWS Student Builder Group VIT**.

---

## What it does

Today, students ask for cleaning in a WhatsApp group ("223 ROOM NO. req. cleaning"). Requests get buried, and nobody knows who is handling what. CleanVIT replaces that:

| Who | What they do |
|---|---|
| **Student** | Signs in with their VIT Google account and picks their block and room once. Asks for cleaning: **Full room**, **Washroom** (left or right wing of their floor), or both, plus when they'll be in the room. Follows the request live, then confirms it's clean or reports a problem. |
| **Block supervisor** | Sees only their own block's requests, oldest first. Calls a housekeeper and marks the request assigned. Can close a request as "couldn't clean" with a reason, and reply to feedback. |
| **Admin** | Manages blocks and supervisors. |

### How a request moves

```
PENDING ──(supervisor assigns)──► ASSIGNED ──(student confirms)──► CLEANING_DONE
   │                                  │
   ├─(student cancels)──► CANCELLED   ├─(supervisor: couldn't clean)──► COULD_NOT_COMPLETE
                                      └─(no answer from student in 48 h)──► UNCONFIRMED
```

10 blocks: A, B, C, D, G, J, M, Q, R, T. Each floor has two wings, and each wing has its own washroom.

---

## Try it

The live app runs in **demo mode** with sample data, so no account is needed:

- On the login screen, tap **Student** or **Supervisor** under "Try the demo".
- In the orange bar at the top, tap the other role (⇆ Student / ⇆ Supervisor) to swap, or **Exit demo** to go back.
- Supervisor demo logins are `supA` … `supT`. The password is shown on the login screen.
- Demo data lives in your browser, so each person has their own copy.

To install it as an app, open the link on a phone and choose **Add to Home Screen** or **Install**.

For the demo script, see [docs/demo-steps.md](docs/demo-steps.md).

---

## Project layout

| Folder | What | Owner |
|---|---|---|
| [`client/`](client/README.md) | The app: React 19, TypeScript, Vite, Tailwind CSS. It's an installable PWA, and it runs in demo mode when no server is set. | Yashraj |
| [`server/`](server/README.md) | REST API: Fastify, TypeScript, Prisma | Sohum |
| [`server/prisma/`](server/prisma/Readme.md) | PostgreSQL schema, sample data, demo reset, block isolation check | Yash |
| [`docs/`](docs/) | Demo steps and steps to put the server online | |

---

## Run it locally

**App only (demo mode):**

```powershell
cd client
npm install
npm run dev
```

Open http://localhost:5173.

**With the real server:** see [server/README.md](server/README.md). It needs Docker for PostgreSQL. Then set `VITE_API_URL=http://localhost:3000` in `client/.env`.

---

## Status

- **Done:**
  - The app, live in demo mode: student and supervisor flows, the installable app, and an AWS partner strip.
  - The server API and database with sample data for all 10 blocks.
- **Next:**
  - Put the server and database online, and set up Google sign-in. Steps are in [docs/server-online-steps.md](docs/server-online-steps.md).
  - Then point the live app at the server.

## Contributing

Work on a branch and open a pull request. Don't push straight to `main`. See [CONTRIBUTING.md](CONTRIBUTING.md).
