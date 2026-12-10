# CleanVIT demo steps (Friday 11 Dec)

About 5 minutes. One person drives the app, one person talks.

## Before the demo (10 minutes early)

1. **Pick the setup.**
   - **Demo mode (no server):** run the client locally (`npm run dev` in `client/`, no `VITE_API_URL`) and open it on **one laptop, in two tabs of the same browser**. Demo data lives in that browser, so a phone and a laptop will *not* see each other's changes.
   - **Real server (if Sohum's server and Yash's database are online):** the student can be on a phone and the supervisor on the laptop.
2. **Reset the data.** Tap the **Student** demo, then Profile → **Reset demo data**. The sample requests are timed from when they were created, so without a reset they show "waiting 2 days".
3. **Tab 1 = student:** tap **Student** (Rahul, A-418). **Tab 2 = supervisor:** tap **Supervisor** (A-block).
4. Rahul starts with an open request. Cancel it in tab 1 (Details and feedback → **Cancel this request**) so you can show a new one.
5. **Optional:** install the app on a phone (Android Chrome ⋮ → Install app; iPhone Safari Share → Add to Home Screen) to show it opens like a real app.

## The story

**1. The problem (talk, 20 s).** "Today students message the block supervisor on WhatsApp to get their room cleaned. Requests get lost, nobody knows the status, and there's no record."

**2. Student requests cleaning (tab 1).**
- Show the login screen: VIT Google sign-in and the supervisor login.
- Home → **Request room cleaning**.
- Pick **Full room** and **Washroom**, then which washroom: **Left wing** or **Right wing** (each floor has two).
- Under "When are you free?" point out the **"Please be in your room"** note. Pick **Today** and a slot, or **Other time** and type a range.
- Add a note, e.g. "Key is with the warden", then **Send request**.
- Home now shows **Pending**, step 1 of 3, and the "Be in room" reminder.

**3. Supervisor sees it straight away (tab 2).**
- The new request is at the top of **Pending**, with a red edge, room number, what to clean, the student's free time and how long it's been waiting.
- Tap **Mark assigned** (after calling a housekeeper).

**4. Student sees the update (tab 1).**
- The status changes to **Assigned**, step 2 of 3, without refreshing.
- Open **Details and feedback** and send a message, e.g. "Thanks, I'm in the room now."

**5. Supervisor replies (tab 2).** Open the request, read the message, reply.

**6. Student confirms (tab 1).** Tap **Mark cleaning done**, then **Yes, it's clean**. It moves to **History**, and the supervisor sees it under **Closed**.

**7. The edge cases (talk, 30 s, show only if asked).**
- One open request per room: Request cleaning again shows "Room already has an open request".
- Supervisor **"Couldn't clean it"** with a reason (e.g. no one was in the room).
- Each block's supervisor only sees their own block.

**8. Wrap up (talk, 20 s).** Works on any phone, installs like an app, built by Yash (database), Sohum (backend) and Yashraj (frontend), in partnership with AWS Student Builder Group VIT.

## If something goes wrong

- **Wrong or stale screen:** reload the page once or twice; the app may be showing an older saved copy.
- **Stuck in a role:** use the orange **Demo mode** strip at the top: switch role or **Exit demo**.
- **Data looks messy:** Profile → **Reset demo data**, then sign in again.
- **Real server down:** switch to demo mode (the same link, no server needed) and carry on.
