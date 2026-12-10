# Working together on CleanVIT

How we use Git and GitHub so three people can work at the same time without breaking each other's code.

Repo: https://github.com/AWS-Student-Builder-Group-VIT/CleanVIT

| Person | Owns | Folder |
|---|---|---|
| Yash | Database | `server/prisma/` |
| Sohum | Backend | `server/src/` |
| Yashraj | Frontend (PWA) | `client/` |

---

## 1. The rules

1. **Nobody pushes to `main`.** All work happens on a branch.
2. **Everything reaches `main` through a pull request (PR)** that one other person has approved.
3. **`main` must always run.** If it's on `main`, anyone can pull it and start working.
4. **Small PRs, merged often.** One feature or fix per PR. Aim to merge at least once a day.
5. **Pull `main` before you start, and again before you open a PR.**
6. **Stay in your own folder.** If you need to change someone else's folder, tell them first.
7. **Never commit secrets.** No `.env` files, passwords, API keys or database URLs.
8. **Never force-push** to `main` or to a branch someone else is using.

---

## 2. Protect `main` (repo admin, once)

So rule 1 is enforced and not just a promise, the repo admin should go to GitHub → **Settings → Branches → Add branch protection rule** for `main` and turn on:

- Require a pull request before merging
- Require 1 approval
- Dismiss stale approvals when new commits are pushed
- Block force pushes
- Block deletions

Also go to **Settings → General → Pull Requests** and:

- Allow only **Squash merging**, so each PR becomes one clean commit on `main`
- Turn on **Automatically delete head branches**

---

## 3. Branch names

Use the format `type/area-short-description`. Use lowercase and hyphens.

| Type | Use for | Example |
|---|---|---|
| `feat/` | New feature | `feat/fe-login-screen` |
| `fix/` | Bug fix | `fix/be-duplicate-request-check` |
| `db/` | Schema, migration or seed change | `db/add-request-events` |
| `chore/` | Setup, config, dependencies | `chore/fe-add-shadcn` |
| `docs/` | Documentation only | `docs/api-list` |

The area is `fe` (frontend), `be` (backend) or `db` (database).

One branch per task. When the PR is merged, the branch is finished, so start a new one for the next task.

---

## 4. Everyday workflow

### Start a task

```powershell
git switch main
git pull
git switch -c feat/fe-login-screen
```

### Save your work as you go

```powershell
git add client/src/pages/Login.tsx
git commit -m "feat(fe): add login screen layout"
```

Commit small, working steps. Prefer `git add <files>` over `git add .`, so you don't commit files by accident.

### Push your branch

```powershell
git push -u origin feat/fe-login-screen
```

After the first push, plain `git push` is enough.

### Keep your branch up to date with `main`

Do this at least once a day, and always before opening a PR:

```powershell
git switch main
git pull
git switch feat/fe-login-screen
git merge main
```

If there are conflicts, see [section 8](#8-merge-conflicts).

### Open a pull request

On GitHub, click **Compare & pull request** on your branch, fill in the template from [section 6](#6-pull-requests), and add a reviewer.

### After your PR is merged

```powershell
git switch main
git pull
git branch -d feat/fe-login-screen
```

---

## 5. Commit messages

Write them as `type(area): what changed`, in the present tense.

```
feat(fe): add supervisor dashboard tabs
fix(be): block second open request for same room
db: add index on requests (block_id, status)
chore(fe): install vite-plugin-pwa
```

Good: `fix(be): only owner can confirm a request`
Bad: `fixed stuff`, `final`, `asdf`, `changes`

---

## 6. Pull requests

### Keep them small

- Under about 300 changed lines, not counting lock files.
- One task per PR. If the description needs the word "and", it's probably two PRs.
- If a feature isn't finished but you want early feedback, open it as a **Draft PR**.

### Description template

Paste this into every PR:

```markdown
## What
One or two sentences on what this PR does.

## Why
Which task from the plan this is.

## How to test
1. Run ...
2. Open ...
3. You should see ...

## Screenshots
(Frontend changes only: before and after, on a phone-sized screen.)

## Checklist
- [ ] Runs locally with no errors
- [ ] Merged latest `main` into this branch
- [ ] No `.env`, secrets or `console.log` debugging left in
- [ ] Told the team if this changes the API, the database or a shared file
```

### Who reviews whom

| PR from | Reviewed by | Why |
|---|---|---|
| Yash (database) | Sohum | The backend uses the schema |
| Sohum (backend) | Yash, or Yashraj for API changes | Yash checks queries; Yashraj checks the API the app calls |
| Yashraj (frontend) | Sohum | Checks the app calls the API correctly |

### Reviewing

- **Review within 2 hours** during the 3-day sprint. A PR left waiting blocks someone.
- Pull the branch and run it if it changes behaviour.
- Comment on the code, not the person. Suggest a fix: "Could this check `status === 'ASSIGNED'` first?" is better than "This is wrong."
- Mark comments **nit:** if they're small and shouldn't block merging.
- Approve when it works and is safe. It doesn't have to be perfect.

### Merging

- The **author** merges their own PR after it's approved and checks pass.
- Always use **Squash and merge**.
- Post in the team chat after merging something others depend on, such as "API for requests merged, pull main".

---

## 7. Files that cause trouble

Some files are shared, and two people changing them at once causes conflicts or breaks things.

| File | Rule |
|---|---|
| `server/prisma/schema.prisma` | **Only Yash changes it.** Need a new column? Ask Yash. |
| `server/prisma/migrations/` | Only Yash creates migrations. Never edit a migration that's already merged; make a new one. |
| `package-lock.json` | Don't edit by hand. If it conflicts, take `main`'s version, then run `npm install` again. |
| `client/vercel.json` | Ask the team before changing it. It controls the live app (cleanvit-real.vercel.app). |
| `.env.example` | Update it whenever you add a new environment variable, with a dummy value. |
| The API list (routes, request and response shapes) | Sohum owns it. Changing an endpoint? Tell Yashraj **before** you change the code. |

### Database changes (Yash)

1. Change `schema.prisma` on a `db/` branch.
2. Run `npx prisma migrate dev --name short-description`.
3. Commit the schema **and** the new migration folder together.
4. In the PR, say what the others need to run after pulling.

### After pulling a database change (everyone else)

```powershell
cd server
npm install
npx prisma migrate dev
npx prisma generate
```

---

## 8. Merge conflicts

Conflicts are normal; they just mean two people changed the same lines.

1. Run `git merge main` on your branch.
2. Open each conflicted file. Your editor shows both versions between `<<<<<<<` and `>>>>>>>`.
3. Keep the right code (often a bit of both), and delete the markers.
4. Run the app to check it still works.
5. Commit and push:

```powershell
git add <the files you fixed>
git commit -m "chore: merge main into feat/fe-login-screen"
git push
```

If the conflict is in someone else's code, **ask them** instead of guessing.

---

## 9. Secrets and environment variables

- `.env` is in `.gitignore`. Keep it that way.
- Put every variable in `.env.example` with a fake value, for example `DATABASE_URL=postgresql://user:password@localhost:5432/cleanvit`.
- Share real values privately, in a direct message, not in the group chat or in the repo.
- Never paste secrets into an AI chat.
- If a secret is ever committed, tell the team **at once**. Deleting the file isn't enough: change the password or key.

---

## 10. Using AI assistants

- Read and run AI-written code before you commit it. You own what you commit.
- Keep AI changes inside your own folder and your current task. Don't let it "tidy up" other people's files.
- Ask it to follow the branch and commit rules in this file.
- Don't commit large AI rewrites in one go. Split them into small PRs a reviewer can actually read.

---

## 11. Talking to each other

- **Morning check-in (15 min):** what you did, what you're doing today, what's blocking you.
- **Starting something that touches shared code?** Say so in the chat first.
- **Stuck for more than 30 minutes?** Ask. Someone else may have the answer in 2 minutes.
- **Going offline?** Push your branch first, even if unfinished, so your work isn't stuck on your laptop.
- **Disagreement on an approach?** Talk for 5 minutes. If still stuck, the owner of that folder decides.

---

## 12. If `main` breaks

1. Tell the team straight away.
2. Find the PR that broke it.
3. On GitHub, open that PR and click **Revert**. This creates a new PR that undoes it; merge that.
4. Fix the problem on a new branch, calmly.

Don't fix it with quick pushes to `main` and don't force-push.

---

## Cheat sheet

| I want to | Command |
|---|---|
| See which branch I'm on and what changed | `git status` |
| Start a new task | `git switch main`, `git pull`, `git switch -c feat/fe-xyz` |
| Save work | `git add <files>`, `git commit -m "feat(fe): ..."` |
| Upload my branch | `git push` (first time: `git push -u origin <branch>`) |
| Get latest `main` into my branch | `git switch main`, `git pull`, `git switch <branch>`, `git merge main` |
| Undo changes to a file I haven't committed | `git restore <file>` |
| Undo my last commit but keep the changes | `git reset --soft HEAD~1` (only if not pushed) |
| See recent commits | `git log --oneline -10` |
| Stash unfinished work to switch branch | `git stash`, then later `git stash pop` |
