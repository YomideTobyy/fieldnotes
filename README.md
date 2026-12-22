<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branding/out/logo-dark.svg">
  <img src="branding/out/logo.svg" alt="FieldNotes" width="280" height="64">
</picture>

# FieldNotes

[![CI](https://github.com/YomideTobyy/fieldnotes/actions/workflows/ci.yml/badge.svg)](https://github.com/YomideTobyy/fieldnotes/actions/workflows/ci.yml)

Offline-first survey and fieldwork collection platform.

## How this was built

FieldNotes was built with Claude Code (Anthropic's coding assistant) from
prompts and design decisions written by the project's author, in small phases.

- **Tests:** every phase added automated tests (unit and end-to-end). Browser
  tests came in Phase 3, and in Phase 5 a mutation check: it removes each
  security check in turn and confirms a test fails.
- **Independent security reviews** (a separate reviewer, read only, after the
  build) were done on the phases that changed security-sensitive code:
  Phase 2 (refresh tokens, rate limiting, deactivation, CSV export), 5
  (project isolation), 8 (production setup), 9 (sign-in and password
  recovery, and again for 9g), 10 (email change, then its undo link and the
  24-hour wait), 11 (audio uploads), 11b (voiding and erasing) and 11c (app
  identity). Every finding was fixed, or recorded as accepted with the reason.
  Phases 1, 3, 4, 6 and 7 had no separate review.
- **Real phones:** the Android app is also tried by hand on a real phone. What
  a computer can't test (a real call, a locked screen, a killed app) is on a
  checklist under "The Android app".

The decisions, and what each review found, are recorded below under
"Decisions".

| Part | Path | Status |
|---|---|---|
| API (NestJS 12, Prisma 7, Postgres) | `apps/api` | Phase 5: many independent research projects on one server (members, roles, join codes, isolation) |
| Shared Zod schemas + types | `packages/shared` | Forms, answers, auth, sync, job contracts |
| Database: Prisma schema, migrations, client | `packages/db` | Used by the API and the worker |
| Worker (BullMQ 6, Redis) | `apps/worker` | Phase 3c: exports and AI theme analysis as background jobs |
| Web dashboard (Next.js 16) | `apps/web` | Phase 5: projects with a switcher, team and join code per project, form builder, submissions, exports, AI themes, accounts |
| Mobile (Expo SDK 58, React Native) | `apps/mobile` | Phase 5: create an account, join projects by code (several at once), forms by project, interviews offline, sent automatically; installable Android app (APK) |

## Running locally

### Prerequisites

- **Node.js 22.12+ or 24** (the LTS lines; check with `node --version`)
- **Docker Desktop**, running
- **pnpm 10**, through Corepack (ships with Node):

  ```powershell
  corepack enable        # once per machine; if it fails with a permissions error: npm install -g pnpm@10.12.1
  pnpm --version         # 10.12.1, pinned in package.json
  ```

### First-time setup

Run from the repo root. The commands are PowerShell; on macOS/Linux use `cp` instead of `Copy-Item`.

1. **Create your `.env`** from the template:

   ```powershell
   Copy-Item .env.example .env
   ```

   Then edit `.env`:
   - Set `POSTGRES_PASSWORD`, and put the same password inside `DATABASE_URL`.
     Use only letters, digits, `-` and `_` in this password. Characters such as `#`, `/`, `%` or `?` break the URL.
   - Set `JWT_SECRET` to a long random value (at least 32 characters).

   This command prints a random value that is safe for both:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

   `.env` is git-ignored. Never commit it.

2. **Start Postgres and Redis** in Docker:

   ```powershell
   pnpm infra:up
   pnpm infra:ps          # wait until both show "(healthy)"
   ```

3. **Install dependencies.** This also builds `packages/shared` and `packages/db` (which generates the Prisma Client):

   ```powershell
   pnpm install
   ```

4. **Create the database tables** by applying the migrations:

   ```powershell
   pnpm db:migrate
   ```

### Day to day

```powershell
pnpm infra:up          # if the containers are not running
pnpm api:dev           # API on http://localhost:3000; restarts on changes in apps/api and packages/shared
pnpm worker:dev        # background worker (in a second terminal); restarts on changes in apps/worker
pnpm web:dev           # admin dashboard on http://localhost:3001 (in a third terminal)
```

Check it is up: open http://localhost:3000/health; it should show `{"status":"ok"}`.

Check the worker: with `pnpm worker:dev` running, run `pnpm worker:ping hello` in another terminal. It adds a `ping` job to Redis and prints the worker's answer (`pong: hello`). Stop the worker with Ctrl+C: it finishes the jobs it's running first. Press Ctrl+C again to stop at once; any cancelled job goes back to the queue and runs again later.

Open the dashboard: with the API (and Redis) running, start `pnpm web:dev` and go to http://localhost:3001. Sign in, or **Create an account**.
- **Home** lists your projects and your role in each. From there you can **Create a project** (the platform owner always can; others only when `LEAD_SIGNUP=open`) or **Join a project** with its code.
- **The project switcher** in the top bar moves between your projects.
- **Inside a project, a research lead has four sections:**
  - **Forms**: create a form, add and arrange its questions, save the draft and publish it. Each form also has **Submissions**, **Exports** and **AI themes**.
  - **Submissions**: every interview sent for the project.
  - **Team**: the join code (on, off, or a new one), and the members (promote, demote, remove).
  - **Settings**: rename the project, and the project's **AI themes** switch (off by default) with its record.
- **A field worker** sees **My submissions**, and **AI use**: whether AI themes are on for the project, who turned them on, and what they confirmed.
- **Your account** (your name in the top bar): **Preferences** (language, time zone, dates, colours, text size; the app has the same ones), name, email address (while email is set up), password, other devices.
- **The platform owner** also gets **Accounts**: rename accounts, deactivate and reactivate them, and (when email is set up) **Send reset email** to an account's own address. They can't create an account with a password, or set, see or reset anyone's password (Phase 9g); people sign up themselves. Two collapsed sections hold the server's **Email** status (and the test email) and its **AI themes** switch. FieldNotes has no analytics or tracking, and the dashboard's build tool (Next.js) is told not to send usage data either.

Try the mobile app on your phone:
1. Install **Expo Go** from the App Store or Google Play. It runs this app without building it.
2. Put the phone and this computer on the **same Wi-Fi**, and keep the API running (`pnpm api:dev`).
3. Run `pnpm mobile:start` and scan the QR code it shows: with the iPhone camera, or from inside Expo Go on Android.
4. The sign-in screen fills in the **server address** by itself: the computer running Expo, which Expo already knows from the QR code, with the API's port (`API_PORT` from `.env`). Change it only if your API runs elsewhere. The first time, Windows Firewall asks whether Node.js may accept connections: allow it on **private** networks only.
5. Sign in, or tap **Create an account**. Then tap **Join a project** and type the project's join code, which a research lead turns on and finds on the project's **Team** page in the dashboard. One account can be in several projects; the **Home** tab shows a card for each.
6. On **Home**, open the project's **Surveys**, choose one and tap **Start survey**; or, if your research lead gave you a participant prefix, **Participants**, where you add someone and start a survey or a recorded interview with them. Finished work is sent by itself; with no connection it waits on the phone and goes as soon as there is one. The **Sync** tab shows what is waiting.

### Before running on a public server

The steps above are for one computer. FieldNotes has not had a professional security audit, so before people use it over the internet:

- **Secrets:** a fresh `.env` on the server, never copied from a laptop and never committed. A new random `POSTGRES_PASSWORD` and `JWT_SECRET` (the command above). The API refuses a `JWT_SECRET` shorter than 32 characters, so the `change-me` placeholder can't be used by mistake.
- **Who runs it:** set `PLATFORM_OWNER_EMAIL` to your own email **before the first sign-up**, then sign up with it. Otherwise the first person to sign up becomes the platform owner.
- **Who can start projects:** `LEAD_SIGNUP=closed` (the default) means only the platform owner can; `open` lets anyone who signs up start their own, separate projects.
- **HTTPS:** put the API and the dashboard behind a web server that does HTTPS (e.g. Caddy or nginx), and set `TRUST_PROXY` as `.env.example` explains. Without HTTPS, passwords and recordings cross the network unencrypted.
- **Keep Postgres and Redis private.** `docker-compose.yml` only opens them to the machine itself (`127.0.0.1`); keep it that way, and don't open those ports in the server's firewall.
- **Back up** the database **and** the `storage/` folder (interview recordings and exports live there, not in the database).
- **AI themes** send survey answers, notes and transcripts (after removing the personal details it can recognise) to the AI service in `.env`, which charges your account per request. Nothing is sent until you (the platform owner) turn AI themes on **and** a research lead confirms it for their own project (Phase 10). Only set `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` if participants' consent and the ethics approval allow it.
- The helper commands `pnpm seed:dev`, `pnpm seed:demo` and `pnpm platform-owner` are for development: they refuse to run against a database that isn't on the same computer.

### Deploying to a VPS with aaPanel

The production setup, for one server with aaPanel's Nginx (HTTPS) in front of Docker. **Step-by-step guide for the first time, and the first-launch checklist: [scripts/server-first-time.md](scripts/server-first-time.md).**

| File | What it is |
|---|---|
| `Dockerfile` | One file, four images: `api`, `worker`, `web`, `migrate` |
| `docker-compose.prod.yml` | The production stack (project `fieldnotes-prod`) |
| `.env.production.example` | Every production setting, explained; copy to `.env.production` on the server |
| `scripts/deploy.sh` | Update: latest main, build, back up, migrate, restart, health checks, automatic rollback |
| `scripts/migrate.sh` | Only the database migrations (`prisma migrate deploy`) |
| `scripts/backup.sh` | Database + recordings/exports into `/www/backup/fieldnotes`, 14 days kept |
| `scripts/restore.sh` | `--test` (scratch copy, safe) or `--to-production` (disaster recovery) |
| `deploy/nginx/*.conf` | What to paste into each aaPanel site's Nginx config |

In short, on the server (as root):

```bash
git clone https://github.com/YomideTobyy/fieldnotes.git /opt/fieldnotes && cd /opt/fieldnotes
cp .env.production.example .env.production && chmod 600 .env.production   # then fill it in
./scripts/deploy.sh                                                         # first deploy, and every update
```

Then the two sites in aaPanel (Let's Encrypt, Force HTTPS, the Nginx snippets), the nightly backup cron and a restore test: all in the guide.

**The Android app for the real server:** `pnpm mobile:apk:production` (EAS profile `apk-production`; `production` makes a Play Store bundle). Compared with the development build (`pnpm mobile:apk`):

| | Development (`preview`) | Release (`apk-production`) |
|---|---|---|
| Server address in the app | your laptop on the Wi-Fi (typed in) | `https://fieldnotes-api.taiyeorija.com`, built in |
| Plain `http://` | allowed (a laptop has no certificate) | **refused by Android** (`usesCleartextTraffic: false`) |
| Build without an `https://` address | builds | refuses to build |

Before every new release, raise `android.versionCode` in `apps/mobile/app.json` (phones only install an update with a higher number).

### The Android app (installable APK)

Expo Go is for developing. To put FieldNotes on phones as a normal app, build an **APK** (an Android install file) with Expo's build service, **EAS Build**. The build runs on Expo's servers, so you don't need Android Studio. The free plan is enough.

1. Create a free account at https://expo.dev/signup.
2. In the repository folder, sign in and link the project (once):
   ```powershell
   npx eas-cli@27.5.0 login
   cd apps/mobile
   npx eas-cli@27.5.0 init
   ```
   If `init` says it can't write to the dynamic config, copy the `projectId` it prints into `apps/mobile/app.json`, under `expo.extra.eas.projectId`.
3. Build: run `pnpm mobile:apk` (from the repository root). It takes about 10 to 20 minutes and ends with a link and a QR code to download the APK.
4. On the phone, open the link, download the APK and install it. Android asks you, once, to allow installing apps from that source.
5. Open FieldNotes and type the server address once, e.g. `192.168.1.20:3000`. The app remembers it. (An installed app can't know your computer's address the way Expo Go does.)

**Try this once on a real phone** before a real interview (tests on a computer can't). Start an interview with a test participant, start recording, and then:
1. Have someone **call you**, and don't answer, then answer: the recording pauses, and **Resume** continues it.
2. **Lock the screen** for a minute, then unlock: the clock kept running.
3. Open another app and play a video, then come back.
4. **Force-stop FieldNotes** (Settings > Apps) while it records, and open it again: Home offers the cut-off recording, with all but about the last second.
5. Stop, listen from a question's time, finish, and listen again in the dashboard.

To build the address in instead, set `EXPO_PUBLIC_API_URL` for the build: add an `env` entry to the `preview` profile in `apps/mobile/eas.json`. Your `.env` is never uploaded, because EAS leaves out everything `.gitignore` lists.

### Trying the API

Since Phase 5 everything lives in **projects**. Anyone can create an account. The very first account (or the one with `PLATFORM_OWNER_EMAIL`) becomes the **platform owner**, who manages accounts and can always start projects. Each project has **research leads** (`OWNER`) and **field workers** (`COLLECTOR`).

```powershell
$base = "http://localhost:3000"

# 1. Create an account (or log in with POST /auth/login). $auth holds its token.
$auth = Invoke-RestMethod -Method Post "$base/auth/register" -ContentType 'application/json' `
  -Body '{"email":"lead@example.com","password":"choose-a-long-password","name":"Lead"}'
$headers = @{ Authorization = "Bearer $($auth.accessToken)" }

# 2. Who am I, and may I start projects?
Invoke-RestMethod "$base/me" -Headers $headers

# 3. Start a project (you become its research lead), and turn on its join code
$project = Invoke-RestMethod -Method Post "$base/projects" -Headers $headers -ContentType 'application/json' `
  -Body '{"name":"Water study"}'
$p = "$base/projects/$($project.id)"
(Invoke-RestMethod -Method Post "$p/join-code" -Headers $headers).joinCode

# 4. A form in the project
Invoke-RestMethod -Method Post "$p/forms" -Headers $headers -ContentType 'application/json' -Body '{"title":"Household survey"}'
```

Everything inside a project starts with `/projects/:projectId`. If you aren't a member, every such route answers **404**, the same as for a project that doesn't exist. If you're a member with the wrong role, it answers **403**.

| Method & path | Who can call it | Returns |
|---|---|---|
| `GET /health` | anyone | `{ "status": "ok" }` |
| `POST /auth/register` | anyone (10 per IP per 15 minutes) | 201 + token; 409 if the email is taken |
| `POST /auth/login` | anyone | 200 + token, or a generic 401 |
| `GET /me` | any signed-in account | the account, with `isPlatformOwner` and `canCreateProjects` |
| `POST /projects` | platform owner; anyone when `LEAD_SIGNUP=open` | 201 + the project; you are its research lead |
| `GET /projects` | any signed-in account | your projects, with your role in each |
| `POST /projects/join` | any signed-in account (10 tries per IP and per account per 15 minutes) | body `{ "code" }`: you join as a field worker (members keep their role); 404 for a code that matches nothing |
| `GET /projects/:projectId` | members | the project, your role and the member count; the join code only for research leads |
| `PATCH /projects/:projectId` | research leads | rename, or change or clear (`null`) the description |
| `POST /projects/:projectId/join-code` | research leads | turns joining on with a new code, or replaces it |
| `DELETE /projects/:projectId/join-code` | research leads | turns joining by code off |
| `GET /projects/:projectId/members` | research leads | members: name, email, role, joined, active |
| `PATCH /projects/:projectId/members/:userId` | research leads | `{ "role": "OWNER" \| "COLLECTOR" }`; 409 if it would leave no active research lead |
| `DELETE /projects/:projectId/members/:userId` | research leads | removes them (their submissions stay) and replaces the join code; 409 for the last active research lead |
| `GET /users` | platform owner | every account, with `isActive` (no project data) |
| `PATCH /users/:id` | platform owner | change `name` |
| `POST /users/:id/deactivate` | platform owner | the account can no longer log in; all its sessions end immediately; not yourself |
| `POST /users/:id/reactivate` | platform owner | the account can log in again |
| `POST /users/:id/send-reset-email` | platform owner | 202: the worker emails the normal 1-hour reset link to the account's **own** address; nothing about the link comes back; recorded; 409 while email is off; not yourself |
| `GET /users/:id/password-resets` | platform owner | that account's reset record, without project names |
| `POST /projects/:projectId/members/:userId/reset-link` | research leads | 201 + a one-time token (24 h) for a field worker whose every project you lead |
| `GET /me/email-change`, `POST`, `DELETE` | signed in | your email change: whether it is possible, one that is waiting, until when the last one can be undone; ask for one (current password); cancel it |
| `POST /me/email-change/lock`, `GET /me/email-change/history` | signed in | "Lock this change now", from 24 hours after the previous address was sent its undo link (409 before that, or if there is nothing to lock); when your address was changed, locked or changed back |
| `POST /auth/confirm-email`, `/check`, `/lock` | whoever holds the link sent to the new address | confirm the change (link and password), see if the link works, lock the change (from 24 hours after the undo link was sent) |
| `POST /auth/undo-email-change`, `/check` | whoever holds the link sent to the previous address | undo the change within 3 days (once), see if the link works |
| `GET /me/password-resets` | signed in | your own reset record (who, when, how, through which project) |
| `GET /admin/ping` | platform owner | `{ "status": "ok", "message": "pong" }` |
| `POST /projects/:projectId/forms` | research leads | 201 + the form, with an empty draft version 1 |
| `GET /projects/:projectId/forms` | research leads | the project's forms with their latest version |
| `GET /projects/:projectId/forms/:id` | research leads | the form with all its versions |
| `PUT /projects/:projectId/forms/:id/versions/:version` | research leads | replaces a draft's `schemaJson`; 409 if published |
| `POST /projects/:projectId/forms/:id/versions` | research leads | 201 + a new draft copied from the latest version; 409 if a draft exists |
| `POST /projects/:projectId/forms/:id/versions/:version/publish` | research leads | freezes the draft; 422 if its definition is empty or invalid |
| `GET /sync/forms?since=...` | any signed-in account | published versions of **all your projects** (each with its `projectId`), your `projects` with your role, and a `serverTime` to send as `since`; a project joined since then is sent in full |
| `POST /sync/submissions` | any signed-in account | 200 + one result per item: `created`, `duplicate` or `rejected`; a form version of a project you're not in is `unknown_form_version` |
| `GET /projects/:projectId/submissions` | members | newest first, 50 per page; research leads see all, **field workers only their own**; filters `formId`, `formVersionId`, `enumeratorId`, `collectedFrom`, `collectedTo`; `?cursor=` for the next page |
| `GET /projects/:projectId/submissions/:id` | members (field workers: their own) | one submission |
| `GET /projects/:projectId/submissions/export.csv?formId=...` | research leads | CSV of every submission of a form, built while you wait |
| `POST /projects/:projectId/forms/:id/exports` | research leads | starts the CSV in the background: 202, or 200 with the one in progress |
| `GET /projects/:projectId/exports?formId=...` | research leads | the project's exports, newest first |
| `GET /projects/:projectId/exports/:id` | research leads | one export: `status`, rows, size, `snapshotAt`, `expiresAt`, `error` |
| `GET /projects/:projectId/exports/:id/download` | research leads | the finished file; 409 while not ready or if it failed; 410 once expired |
| `GET /projects/:projectId/forms/:id/questions/:questionId/redaction-preview` | research leads | what an AI analysis would send, before and after personal details are removed. **Sends nothing.** |
| `POST /projects/:projectId/forms/:id/analyses` | research leads | `{ "questionId" }`: starts an AI theme analysis; 202, or 200 with the one in progress |
| `GET /projects/:projectId/analyses?formId=...` | research leads | the project's analyses, newest first |
| `GET /projects/:projectId/analyses/:id` | research leads | one analysis, with its `result` |

Send the token as `Authorization: Bearer <accessToken>`. Access tokens expire after 15 minutes (`ACCESS_TOKEN_TTL_SECONDS`); get new ones with the refresh token, as described below. Request bodies can be up to 1 MB.

| Method & path | Who can call it | Returns |
|---|---|---|
| `POST /auth/refresh` | anyone with a refresh token | 200 + a **new** access token **and a new** refresh token; 401 if the token is unknown, expired, already used or its session ended |
| `POST /auth/logout` | anyone with a refresh token | 204; ends that session (its access tokens stop working immediately) |

**Sessions: exactly what the mobile app must do**

1. **Log in once** with `POST /auth/login`. Keep both tokens:
   - `accessToken` in memory;
   - `refreshToken` in the phone's secure storage (Keychain on iOS, Keystore / EncryptedSharedPreferences on Android, `expo-secure-store` in Expo). Never put it in plain files or logs.
2. **Send the access token** on every API call as `Authorization: Bearer <accessToken>`.
3. **When the access token is about to expire** (after `expiresIn` seconds), or a call returns 401, call `POST /auth/refresh` with `{ "refreshToken": "<current refresh token>" }`.
   - The response holds a new access token **and a new refresh token**.
   - Save the new refresh token immediately, **replacing** the old one. Each refresh token works exactly once.
   - Then retry the failed call once.
4. **Only one refresh at a time.** If several calls fail together, let one of them refresh and make the others wait for its result. Two refreshes with the same token count as token theft, and the session ends.
5. **If `/auth/refresh` returns 401**, the session is over: expired, revoked, logged out, or ended because an old token was reused. Clear both tokens and show the login screen. **Interviews saved on the phone stay queued**: upload them after logging in again.
6. **Staying logged in offline:** the refresh token lasts 30 days from its last use (`refreshExpiresIn`). An enumerator who opens the app at least once a month with some connectivity stays logged in.
7. **Logging out:** call `POST /auth/logout` with the refresh token, then delete both tokens from the phone.

**Form lifecycle:**
1. `POST /projects/:projectId/forms` creates version 1 as an empty draft.
2. `PUT` the questions into the draft (the body is `{ "schemaJson": { "questions": [...] } }`).
3. `.../publish` freezes the draft.
4. To change a published form, `POST /projects/:projectId/forms/:id/versions` starts version 2 as a copy, which you edit and publish in turn.
5. A form has at most one draft at a time.

A question id used in a published version must keep its question type in later versions.

**Syncing (what the mobile app does):**
- **Download forms:** call `GET /sync/forms`, store the returned versions by `id`, and keep `serverTime`. Next time, send it back as `?since=<serverTime>`. Versions published in the last minute before `since` are sent again on purpose (this protects against clock and timing gaps), so store them by id and ignore repeats.
- **Upload interviews:** send `POST /sync/submissions` with `{ "submissions": [ { "id", "formVersionId", "answers", "collectedAt" } ] }`.
  - Generate `id` (a UUID) on the phone when the interview is saved, and reuse it on every retry.
  - Keep each batch to at most 100 items and 1 MB.
- **Reading the results:**
  - `created` or `duplicate`: the interview is safely stored, so mark it as synced.
  - `rejected`: sending it again unchanged won't help; show the errors.
  - A 5xx response or a network error: retry the whole batch. That's always safe, because nothing is ever stored twice.

### Upgrading an existing database to projects (Phase 5)

Phase 5 adds a migration, `20261124180000_projects`. Run it once on your dev database:

```powershell
pnpm infra:up            # Postgres and Redis running
pnpm build               # the shared packages and the new database client
pnpm db:deploy           # applies the projects migration
```

What it does to existing data (nothing is deleted):
- Everything moves into one project, **"Default project"**:
  - every form, and with them every version, submission, export and analysis;
  - the old join code.
- Every old **ADMIN** becomes a **research lead** of it, and every **ENUMERATOR** a **field worker**.
- The first active admin becomes the **platform owner**.
- The global role column and the old single join code table are removed.

After it, sign in to the dashboard as before: your forms are under **Default project**. On phones, the app refreshes its forms once to learn their projects.

### Upgrading an existing database to participants and recorded interviews (Phase 6)

Phase 6 adds a migration, `20261124210000_participants_interviews`. It only adds tables and columns (nothing existing changes). Back up first, then run it once:

```powershell
pnpm infra:up
pnpm build
pnpm db:deploy
```

After it, every existing form is a **survey**. On phones, the app refreshes its forms once to learn each form's kind and the account's participant prefix.

### Upgrading to transcripts and themes across interviews (Phase 7)

Phase 7 adds two migrations: `20261126120000_transcripts` (a new table) and `20261126130000_analysis_scopes` (analyses can now be about an interview question or a whole project; existing analyses are kept and given their project). Back up first, then:

```powershell
pnpm infra:up
pnpm build
pnpm db:deploy
```

### Upgrading to accounts and password recovery (Phase 9)

Phase 9 adds three migrations: `20261215090000_lead_participant_prefixes` (every research lead without a participant prefix gets one, made from the project's name) and `20261215100000_password_recovery` (two new tables: reset links, and the record of every password reset) and, from Phase 9g, `20261216090000_owner_reset_email` (one new kind of record: "reset email sent at the platform owner's request"). All only add things. Back up first, then:

```powershell
pnpm infra:up
pnpm build
pnpm db:deploy
```

Nothing else is needed on your computer: "Forgot password?" by email stays off until you set the five `SMTP_` settings (see `.env.example`). On the server, `./scripts/deploy.sh` runs the migrations; `PUBLIC_WEB_URL` must be in `.env.production` (see "Updating to Phase 9" in `scripts/server-first-time.md`).

### Upgrading to preferences, email change and the AI switches (Phase 10)

One migration, `20261216120000_settings_email_change_ai_switches`: four new tables and one empty column; nothing that exists is changed. Back up first, then:

```powershell
pnpm infra:up
pnpm build
pnpm db:deploy
```

**AI themes are off after the upgrade, everywhere**, even if you used them before: the platform owner turns them on under **Accounts > AI themes**, then a research lead of each project under **Settings > AI themes**. Earlier results stay readable. On the server, `./scripts/deploy.sh` does everything; no new setting is needed.

### Upgrading to the undo link for email changes (after Phase 10)

One migration, `20261217090000_undo_email_change`: one new table and a few empty columns; nothing that exists is changed. Back up first, then run the same three commands as above. No new setting. An address changed *before* this upgrade has no undo link.

The later rule that a change can be locked only from 24 hours after the previous address was emailed needs no migration and no setting: update the code, then `pnpm build` (on the server, `./scripts/deploy.sh`). It also counts for changes made before the update.

### Upgrading to one recording per interview and the new app (Phase 11)

One migration, `20261217120000_recording_start`: one empty column; nothing that exists is changed. Back up first, then run the same three commands as above. No new setting, and nothing to change in Nginx.

**Update the server first, then the phones.** The older app keeps working with the new server; the new app sends start times that an older server doesn't know. Before installing the new app over the old one, finish and send open interviews (the phone's data stays either way). The Android app was version 0.2.0 (`versionCode` 2) for Phase 11, and is 0.2.1 (`versionCode` 3) since Phase 11c (new icon and launch screen).

### Upgrading to voiding and erasing (Phase 11b)

One migration, `20261221120000_void_and_erase`: three empty columns on surveys and on interviews, two on analyses, three new tables, and new versions of the database rules that keep collected data append-only. Nothing that exists is changed or rewritten, and it is quick (it reads the surveys and interviews tables once, to check the new rules). Back up first, then run the same three commands as above; on the server, `./scripts/deploy.sh` does all of it. No new setting: the worker now also deletes audio files, and its image already knows where they are.

**Update the server first, then the phones.** Older apps keep working, but they don't hide what was voided or erased after it was sent, and an erased item sent again shows there as "needs attention" with a message, instead of disappearing.

### Voiding and erasing data

Surveys and interviews are kept exactly as they arrived: the database refuses to change or delete them. A **research lead** of the project can still take one out, in two ways, from its menu (**More**) on the participant's page or the survey's page:

| | **Void** | **Erase permanently** |
|---|---|---|
| For | test data, duplicates | withdrawn consent, real junk |
| What happens | hidden everywhere (lists, counts, exports, AI themes, the phone after its next sync); kept in the database with the reason, who and when | answers, notes, transcript and audio are deleted for good |
| Undo | **Restore**, under "Voided" on the participant's page | none |
| Asks for | a reason (up to 200 characters) | the participant's code (a survey without a participant: its reference) **and** your password |

Field workers can do neither (they get "not allowed"); the platform owner can't either, unless they are a research lead of that project. Every void, restore and erase is recorded (who, what kind, which participant, when, the reason), never the content. That record is kept for good, also after an erase, so **a void reason must say nothing about the person** ("test data", "sent twice", "consent withdrawn"; the dialog says so). Erasing is limited to 20 an hour per person.

**The honest limits of erasing:**
- **Backups** keep an erased item until they are deleted: after `BACKUP_KEEP_DAYS` (14 days by default). Restoring an older backup brings it back; erase it again.
- **Export files made earlier** are not changed, and copies people downloaded are out of reach. The server deletes its export files after `EXPORT_RETENTION_DAYS` (7 by default); make a new export.
- **AI theme results** that may have read the item are marked "out of date, run again"; when it was erased, quotes that may come from it are removed. Voiding keeps the quotes (nothing is gone, and only research leads see analyses): run the analysis again to leave the voided item out.
- **A phone** that still holds an erased item (of the person who collected it) is told to delete it when it next sends, and it is never stored again. Work that is still waiting to be sent on a phone is never touched by what the server says.
- **The server's administrator** (whoever can open the database or the storage volume) can technically read anything until it is erased, and backups until they expire.
- Interview numbers in downloaded file names (`interview-2`) count the interviews that still exist, so they can shift after an erase.

### Recording a demo safely

A screen recording is copied, shared and kept. So never record a project with real participants, not even "just the list": use the demo project, where every person, answer and transcript is made up.

1. **Use your own computer, not the server.** Run `pnpm infra:up`, `pnpm db:deploy`, then `pnpm seed:demo`. It makes the project **"DEMO (made-up data): livelihoods study"** with eight made-up participants (DEMO-001 to DEMO-008), their survey answers, and six interviews with notes and transcripts. It prints two demo sign-ins; do this *before* you start recording, so the passwords are not in the video.
2. **Start** `pnpm api:dev`, `pnpm worker:dev` and `pnpm web:dev`, and sign in as `demo.lead@example.com` **in a private browser window**: no other project, name, bookmark or saved password is on the screen. (Your own account would show your real projects in the switcher.)
3. **For AI themes** (a real request to the AI service; a cent or less with the default model):
   - the key must be in your `.env` (`OPENAI_API_KEY`). Never open `.env`, or a terminal that shows it, while recording;
   - as the platform owner, before recording: **Accounts > AI themes > Turn on AI themes**;
   - as the demo lead: **Settings > AI themes**, read and tick the confirmation, turn it on. This is a good part to show;
   - **AI themes > Preview**: shows that the invented phone number, email address and names are replaced by `[PHONE]`, `[EMAIL]` and `[NAME]`. Then **Run the analysis**.
4. **On the phone**, sign in as `demo.worker@example.com`. Turn on "Do not disturb", and record no real voice but your own: a test recording is real data too. Don't add real people to the demo project.
5. **Afterwards**, turn AI themes off again for the demo project, then for the server. `pnpm seed:demo` at any time gives both demo accounts new passwords and signs them out everywhere.

The demo interviews have transcripts but no audio. (An older "Demo: livelihoods study" project, made by earlier versions, is left as it is; it may hold your own test recordings, so don't record that one.)

### Adding a language

The interface is in English only, on purpose: research tools need careful wording, so FieldNotes ships no machine translations. All the text is in two files, so a person can translate it:

1. Add the language to `LANGUAGES` in `packages/shared/src/preferences.ts`, under its [two-letter code](https://en.wikipedia.org/wiki/List_of_ISO_639_language_codes) and **its own name**, e.g. `fr: 'Français'`. It then appears in the language picker of both the dashboard and the app.
2. Copy `apps/web/src/i18n/en.json` (dashboard) and `apps/mobile/src/i18n/en.json` (app) to `fr.json` beside them, and translate the texts on the right. Keep the keys on the left. Keep `{name}` (the code fills it in) and `<b>...</b>`, `<link>...</link>` (shown bold, as a link); they may move within the sentence. Texts ending in `_one` / `_other` are chosen by a number; add `_zero`, `_two`, `_few` or `_many` if the language needs them (see [Unicode's plural rules](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html)).
3. Add the file to `FILES` in both `translate.ts` files (one `import`, one entry). Run `pnpm build` and `pnpm test`: the compiler complains if a file is missing, and a test if a key is misspelled.

Anything left out is shown in English, so a language can be added in parts. Dates and numbers follow the language by themselves. **Still English** in any language: problem messages written by the server ("That is not your current password."), the emails, and the AI confirmation sentence (it is kept in the record word for word). The text of form questions is whatever the research lead types.

### Smoke test: the one-command final check

```powershell
pnpm smoke
```

This runs [scripts/smoke.ps1](scripts/smoke.ps1). It needs only Docker Desktop running, and **doesn't use your dev database, your Redis or your `.env` connection settings**. It does the following:
1. Starts its **own throwaway Postgres and Redis containers** on free ports, applies the migrations, builds the code, and starts the API and the worker.
2. Walks through a full field-work day:
   - The first account registers and becomes the platform owner.
   - It starts **project A** and creates and publishes a form. A field worker signs up themselves.
   - The field worker joins project A with its code (a wrong code is refused) and downloads the forms.
   - The rest of the day: upload a submission (expect `created`), upload it again (expect `duplicate`), upload a bad one (expect `rejected`), fetch submissions as the research lead (the field worker sees only their own and can't export), preview what an AI analysis would send (the phone number in the answer must be replaced by `[PHONE]`; no AI request is made), export the CSV, request a background export, wait for the worker to finish it, download it (it must be identical to the direct export), refresh the token, deactivate the field worker, and confirm they're locked out.
3. Then a **second, separate project**:
   - A second account signs up. With `LEAD_SIGNUP` closed, it can't start a project.
   - The platform owner starts **project B**, hands it to that account as research lead, and leaves it.
   - Lead B publishes a form, and B's own field worker sends an interview.
4. Then the **isolation checks**:
   - Project A's lead and field worker get 404 for every route of project B.
   - B's ids used through A's own addresses are "not found" too.
   - The platform owner (not in project B) has no way to make an account with a password, set a password or get a reset link (404), "Send reset email" is refused while email is off, and their own pages (accounts, reset records, project list, sync) show nothing of project B.
   - Lead B sees nothing of A.
   - An upload against B's form by A's field worker is refused, and nothing is stored.
   - The dashboard shows project A's pages, and answers 404 for project B's.
5. Then the **settings checks** (Phase 10): preferences belong to one account; an email change is offered only while email is on; a new AI analysis is refused until the platform owner and a research lead have both turned AI themes on, nobody else can, and the AI key is in no answer, page or log. The smoke test uses a made-up AI key and an address where nothing answers, so it can't reach an AI service whatever your `.env` says.
6. Prints `[PASS]` or `[FAIL]` for every step and a final summary.
7. Removes the containers and stops the API and the worker, even if a step fails.

It starts the built web dashboard and checks signing in and out. It then runs **real browser tests** (Playwright, using the Microsoft Edge that comes with Windows; nothing is downloaded). One builds a form: add questions, catch a mistake, publish, and check that a new draft locks the published ids. A second uses the smoke test's own form: read a submission, export and download the CSV, and preview what an AI analysis would send (it never starts one, which would be a paid request). A third has someone sign up on the sign-up page, then the platform owner renames, deactivates and reactivates the account (with no password tools on the page), checking each step from a second browser: what the login page says to that user. A fourth turns a project's join code on, replaces it and turns it off (Team page). A fifth creates a project and switches between projects. Others upload and correct a transcript, change the preferences (and see every page follow), and turn the two AI switches on and off again.

Then it builds the **mobile app for the web** and drives it at phone size:
- sign in, download forms, and go offline;
- create an account, join project A with its code (a wrong code is refused), and fill in interviews: one with mistakes that get caught, one while offline, and one left as a draft. Then send them;
- add a participant with consent, a survey and a recorded interview (one recording; questions ticked while it runs; finishing refused until it is stopped);
- check the finished recording's file format by playing it in Edge;
- open **every screen** in light, dark and extra-large text with a made-up server, and check that nothing is wider than the phone, too small to tap or on top of something else;
- change the preferences (saved to the account; unchanged, with a reason, while offline).

The last step checks, as the research lead, that those interviews reached the server. Add `-SkipBrowser` on a machine without Edge.

The exit code is 0 only if every step passed. Add `-SkipBuild` (`powershell -File scripts/smoke.ps1 -SkipBuild`) to reuse the current build. If something fails, the logs are kept and their folder is printed.

### Running the tests

```powershell
pnpm test              # everything: shared unit tests, then API end-to-end tests
pnpm test:shared       # only the shared package (fast, no database needed)
```

The **shared unit tests** (Vitest) check the Zod schemas and `validateAnswers` in `packages/shared`.

The **API end-to-end tests** (Vitest + supertest) start the whole API in memory and call it over HTTP.

**They never touch your dev database.** Each run:
1. creates a template database on the same Postgres server, named after your dev database plus `_test` (e.g. `fieldnotes_test`), and applies the migrations to it;
2. gives **each test file its own copy** of that template (e.g. `fieldnotes_test_k3x9q2ab`), so no file sees another file's data;
3. drops each copy when its file finishes, and the template at the end.

Some safety rules:
- The run refuses to start if the template name does not end in `_test` or matches the dev database.
- Cleanup only drops copies that the tests created and marked; other databases are never touched.
- Don't run two test runs at the same time: they share the template.

To use a different server or name, set `TEST_DATABASE_URL` to a database ending in `_test`. Postgres must be running (`pnpm infra:up`).

`pnpm --filter @fieldnotes/api test:watch` re-runs the tests as you edit. Each re-run starts from a fresh template.

The **worker tests** (`pnpm --filter @fieldnotes/worker test`) run real jobs through the Redis at `REDIS_URL`. They put every key under a prefix of their own (`fieldnotes-test-xxxxxxxx`), delete exactly those keys at the end, and check that nothing is left. Real jobs, stored under the default `bull:` prefix, are never touched.

The **web tests** (`pnpm --filter @fieldnotes/web test`) check signing in and out, the safety checks, and the session store against the real Redis (under their own key prefix). The most important: eight requests that all need a new token at the same moment cause exactly one refresh, even across two web servers.

**Continuous integration:** on every push and pull request, GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) does the same in a clean environment:
1. starts its own throwaway Postgres and Redis containers;
2. installs with the exact pnpm version and lockfile;
3. builds everything;
4. runs `pnpm test`.

The badge at the top of this README shows the latest result.

### Changing the database schema

1. Edit `packages/db/prisma/schema.prisma`. The schema, the migrations and the generated client live in the shared `packages/db` package, which both the API and the worker use.
2. Create and apply a migration:

   ```powershell
   pnpm db:migrate --name describe_your_change
   ```

3. Commit the new folder under `packages/db/prisma/migrations/`. Never edit a migration that has already been applied; make a new one.

`pnpm db:migrate` also regenerates the Prisma Client. Then rebuild the package (`pnpm --filter @fieldnotes/db build`, or just restart `pnpm api:dev` / `pnpm worker:dev`) so the apps see the change.

Some rules live in hand-written SQL in the migrations, not in `schema.prisma`:
- submissions are append-only,
- published form versions are immutable,
- emails are stored lower-case,
- JSON columns must hold objects.

### Command reference

| Command | What it does |
|---|---|
| `pnpm infra:up` / `infra:down` | Start / stop Postgres + Redis (data is kept in Docker volumes) |
| `pnpm infra:ps` / `infra:logs` | Container status / follow logs |
| `pnpm api:dev` | Run the API with auto-restart |
| `pnpm worker:dev` | Run the background worker with auto-restart |
| `pnpm worker:ping [message]` | Send a `ping` job and wait for the worker's answer |
| `pnpm web:dev` | Run the admin dashboard on http://localhost:3001 with auto-reload |
| `pnpm mobile:start` | Start the mobile app's development server (scan the QR code with Expo Go) |
| `pnpm mobile:apk` | Build the installable Android app (APK) on Expo's servers (EAS Build; needs a free Expo account, see above) |
| `pnpm ai:check` | Check that the AI key works (`OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` with `AI_PROVIDER=anthropic`): one tiny paid request with made-up answers |
| `pnpm build` | Build every package in dependency order |
| `pnpm test` | Run all tests: shared unit tests, the API's end-to-end tests on throwaway databases, and the worker's tests |
| `pnpm smoke` | End-to-end smoke test of the whole API in its own throwaway Postgres container |
| `pnpm db:migrate` | Create + apply migrations (dev database) |
| `pnpm db:generate` | Regenerate the Prisma Client |
| `pnpm db:deploy` | Apply pending migrations without creating new ones (what a server does) |
| `pnpm seed:dev` | Create (or give a new password to) the test enumerator `enumerator@example.com` in your **local** dev database; prints the password once. Refuses any database that isn't on this computer |
| `pnpm seed:demo` | Create (or refresh) the project "DEMO (made-up data): livelihoods study" in your **local** dev database: a research lead `demo.lead@example.com` (dashboard), a field worker `demo.worker@example.com` with participant prefix DW (phone), a survey and an interview guide, and eight made-up participants with answers, notes and transcripts. Prints both passwords once. Touches nothing else. See "Recording a demo safely" |
| `pnpm platform-owner [new-email] [--choose-password]` | Give the platform owner (the account that runs the server) a new password (made up, or typed by you twice, hidden, with `--choose-password`), and optionally a new email, in your **local** dev database; prints the password once and ends that account's old sessions. Stop `pnpm api:dev` first (this rebuilds the API) |
| `pnpm db:studio` | Browse the database in your browser |
| `./scripts/reset-owner-password.sh` | **On the server only:** a new password for the platform owner, and only for the account named by `PLATFORM_OWNER_EMAIL` (asks for that email and the password, hidden; any other email is refused). See `scripts/server-first-time.md` |
| `docker compose down -v` | Stop the containers **and delete all data** |

### Troubleshooting

- **`JWT_SECRET must be at least 32 characters`**: generate one (see setup step 1).
- **`pnpm test` says `No test files found`, or `Cannot reach Postgres`**: Postgres is not running. Run `pnpm infra:up` and wait for `(healthy)`. The test files are there; the setup failed before Vitest could load them.
- **`Invalid URL` at startup**: the password inside `DATABASE_URL` contains a character such as `#`, `/`, `%` or `?`. Use a password made of letters, digits, `-` and `_` (see setup step 1).
- **`password authentication failed`** at startup: the password in `DATABASE_URL` does not match `POSTGRES_PASSWORD`. If you changed `POSTGRES_PASSWORD` after the first `infra:up`, the old password is still stored in the Docker volume. Either change it back, or wipe the data with `docker compose down -v` and start again.
- **The API connects to the wrong database**: a `DATABASE_URL` set in your shell or Windows environment overrides `.env`. The API logs the database it connected to at startup.
- **"Starting new projects is turned off on this server"**: `LEAD_SIGNUP` is `closed` (the default), so only the platform owner can start projects. Either they create it and make you a research lead, or set `LEAD_SIGNUP=open` in `.env` and restart the API.
- **"You are not in any project yet"** (dashboard or app): join one with its code (from its research lead's **Team** page), or create one if you may.
- **"No project has this code"**: the code was replaced (this also happens whenever a research lead removes someone) or joining was turned off. Ask a research lead for the current code.
- **Someone forgot their password**: with email set up (`SMTP_` settings), they use **Forgot password?** on the sign-in page, or the platform owner presses **Send reset email** on their Accounts page (the link goes to the person's own address). Without email, only a research lead can help, and only a field worker whose every project that lead leads (**Reset link** on the Team page). Research leads, and people in projects with different leads, can't recover a forgotten password until email is set up. That is deliberate: nobody, the platform owner included, may be able to take over someone else's account (Phase 9g). The platform owner's own password: `./scripts/reset-owner-password.sh` on the server.
- **Port 3000 or 5432 already in use**: change `API_PORT` / `POSTGRES_PORT` in `.env`. If you change `POSTGRES_PORT`, update `DATABASE_URL` to match.
- **`password authentication failed` even though `.env` hasn't changed**: another project's Postgres container is probably holding port 5432. It may restart by itself when Docker Desktop starts. FieldNotes' container then runs, but with no port on your machine. To check, run `docker ps` and look for which container shows `0.0.0.0:5432->5432/tcp`. Stop the other container, or move FieldNotes to another port with `POSTGRES_PORT`. Then run `pnpm infra:down` and `pnpm infra:up`.
- **The worker says `cannot reach Redis`**: Redis isn't running, or `REDIS_URL` points at the wrong port. Run `pnpm infra:up`. The worker keeps retrying on its own and carries on once Redis is back. It repeats the message every 30 seconds until then.
- **`pnpm worker:ping` says `No worker answered`**: start the worker first (`pnpm worker:dev`) in another terminal.
- **The mobile app can't sign in.** Read the red box's heading:
  - **"Can't reach the server"** means nothing answered at the address shown. Check that `pnpm api:dev` is running, that the phone is on the same Wi-Fi, and the firewall (below). When the API starts, it prints the address phones should use (`from phones on the same network: http://…`).
  - **"Wrong email or password"** means the server answered and said no. The account may not exist in your dev database: `pnpm seed:dev` creates a test enumerator and prints its password.
- **"Create an account" says "Join code not accepted"**: sign-up is off, or the code was replaced. In the dashboard, go to **Users**: the **Sign-up from the app** box shows the current code, or a button to turn sign-up on.
- **Expo Go shows "undefined is not a function" in `server-address.ts`**: an older version of the app crashed when `EXPO_PUBLIC_API_URL` wasn't set. Phase 4 fixed it: pull the latest code and restart `pnpm mobile:start`.
- **The installed APK says "Can't reach the server", but Expo Go works**: check the address typed in the app (an installed app can't fill it in by itself), that the API is running, and that the firewall rule below exists.
- **Windows Firewall for the phone** (run in PowerShell **as administrator**; replace 3000 with your `API_PORT`):
  ```powershell
  # Only if Windows calls your home Wi-Fi "Public" (check with: Get-NetConnectionProfile)
  Set-NetConnectionProfile -InterfaceAlias "Wi-Fi" -NetworkCategory Private
  # Let phones on private networks reach the API and Expo's server
  New-NetFirewallRule -DisplayName "FieldNotes API (TCP 3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
  New-NetFirewallRule -DisplayName "Expo dev server (TCP 8081)" -Direction Inbound -Protocol TCP -LocalPort 8081 -Action Allow -Profile Private
  ```
- **An analysis fails with `Set OPENAI_API_KEY`, `refused the credentials` or `no credit left`**: add your key to `.env` (see `.env.example`), or add API credit at platform.openai.com. Then restart the worker, run `pnpm ai:check`, and request the analysis again. A ChatGPT subscription doesn't include API use.
- **Prisma suggests updating to 8.x**: ignore it for now. Prisma 8 is a pre-release; this project pins the stable 7.10.1.

## Brand

The FieldNotes mark is a notebook page with a folded corner and a short sound
wave: field notes and recorded interviews. Flat shapes, no text in the icon.

| Colour | Use |
|---|---|
| `#14532D` deep green | background of every icon, the launch screen |
| `#F8FAF5` off-white | the page |
| `#F59E0B` amber | the sound wave |

The word "FieldNotes" is never drawn into a picture: it is written in the
system font the app and dashboard already use (Roboto on Android, Segoe UI on
Windows, San Francisco on Apple devices), beside the mark.

**One source, every size.** Edit only the SVG files in [branding/](branding/)
(`mark.svg`, `icon-background.svg`, `wordmark.svg`), then:

```powershell
pnpm brand:build            # makes every PNG, ICO and SVG from them (sharp, no network)
pnpm brand:build --check    # only says whether the committed pictures are up to date (CI runs it)
```

It writes the phone app's icon, Android adaptive and themed (one-colour) icon
layers and launch-screen picture (`apps/mobile/assets/brand/`), the
dashboard's favicons, home-screen icons and the picture shown for shared links
(`apps/web/src/app/`, `apps/web/public/`), the logo files in
`branding/out/`, and [branding/preview.png](branding/preview.png): every icon
at 48, 72, 96 and 192 px on light, dark and coloured backgrounds, cut as
circle, rounded square and squircle the way Android launchers do. Running it
twice on one computer gives the same bytes; `--check` (also run by CI)
compares SVGs byte for byte and pictures by their pixels, because Linux and
Windows write slightly different PNG bytes for the same picture. The output is committed, so building the app or
the dashboard never needs it.

**Changing your mind.** Two other marks in the same colours are ready in
[branding/alternatives/](branding/alternatives/): `open-book` and
`speech-page` (`notebook-page` is the current one). One command swaps and
rebuilds everything:

```powershell
pnpm brand:use open-book    # or speech-page, or notebook-page to go back
```

Then build a new APK (the icon is inside the app) and deploy the dashboard.
Keep the Android package name and signing key: the new app then installs over
the old one.

**Contrast** (WCAG 2.2; 3:1 is the minimum for graphics, 4.5:1 for text):

| Pair | Ratio |
|---|---|
| off-white page on green | 8.67:1 |
| amber wave on green | 4.24:1 |
| amber wave on the off-white page | 2.04:1 (below 3:1; a logo is exempt, and the page shape carries the mark. A darker amber, `#B45309`, would give 4.78:1) |
| green tile on white / on the dashboard's light background / the app's light background | 9.11:1 / 8.48:1 / 8.38:1 |
| green tile on the dashboard's / the app's dark background | 1.97:1 / 2.02:1 (the page inside is 17.05:1 / 17.52:1; the dashboard adds a thin ring in dark mode) |
| "FieldNotes" in green on white (light README logo) | 9.11:1 |
| "FieldNotes" in off-white on GitHub's dark background | 18.01:1 |

**Emails** stay plain text, with no pictures: nothing is loaded from a
server when they are opened (no tracking, no broken images), and they are
signed with the word "FieldNotes".

**Licence.** The artwork (everything in `branding/` and the pictures made from
it) is part of the project and under the same licence as the code: the GNU
Affero General Public License v3.0 only ([LICENSE](LICENSE)).

## Decisions

Choices made where the requirements left room. Each one names the safer option, and why.

(Phase 5 replaced the global ADMIN / ENUMERATOR roles with per-project roles: see "Research projects (Phase 5)" at the end. The earlier sections describe how things were decided at the time; where they say "admin", read "research lead of the project", or "platform owner" for account management.)

### Voiding and erasing (Phase 11b)
- **The append-only rules stay; they got two narrow exceptions.** `Submission` and `Interview` may be updated only to void or to restore: nothing but `voidedAt`, `voidedById` and `voidReason` may change (the trigger compares the whole row as JSON without those three, so a column added later is protected too), and an existing void can't be rewritten or backdated. A database CHECK makes a void complete (all three, a reason of 1 to 200 characters) or none of them. TRUNCATE (which skips row triggers) is refused on these tables and on the two record tables.
- **Erase uses a transaction-local setting, not a SECURITY DEFINER function.** The SQL function `erase_collected_item(kind, id)` sets `fieldnotes.erasing` to that item's id, for its own transaction only, deletes the transcript, recordings and the item, then clears it. The triggers allow a DELETE only of the row whose id (for a recording: its interview's id) equals the setting, **and** whose tombstone (`ErasedItem`) is already written. So ordinary code still can't delete anything (tested), an erase can't reach another item, nothing can be deleted without leaving a tombstone, and the setting ends with the transaction. A SECURITY DEFINER function would run as its owner; but backups are restored with `--no-owner`, so after a restore the owner (and the function's rights) would quietly change. Code that can run any SQL as the app's database account could call either one, so neither is weaker against that; only `RemovalService` calls the function.
- **One transaction** checks the password again under a lock of the account row (a password changed meanwhile, or a deactivated account, stops it), checks again that the person is still a research lead of the project (also for void and restore), locks the item within the project, writes the tombstone (`ErasedItem`: its id and kind, the project, who collected it, when, who erased it; no content; unique per kind, since ids come from phones), the record (`RemovalRecord`), the file list (`FileToDelete`), marks analyses and erases. **After it commits**, the API deletes the audio files; any it can't stay listed and the worker's `delete-files` job (queued at once, and every hour) tries again. File names are checked to be plain recording ids (also by a database CHECK), so no path can be built from them. A missing recordings folder (the storage volume not mounted) stops the deleting instead of counting every file as gone. An audio upload that finishes during an erase is deleted, not kept, and a recording id whose file still waits to be deleted can't be used again.
- **No forgotten filter:** every read of surveys and interviews goes through `notVoided` (packages/db), and a test reads the code of the API, worker and db packages and fails on any read without it (or without a `// voided-ok: <why>` note, e.g. "a duplicate upload is still a duplicate").
- **Analyses:** one that may have read a changed item (same form, or the whole project; running, or finished after the item arrived) gets `outdatedAt`. On erase, quotes are removed from themes that list the item or its participant; a running one keeps no quotes at all (the worker checks under the row's lock). Waiting analyses are locked during a void or erase, so none can take its snapshot halfway; and when the worker saves a result, an erase or void recorded in the project from a minute before its snapshot on also counts (no quotes, out of date).
- **Platform owner / other leads:** they get "not found" (404), as for any project route of a project they are not in, so it doesn't even reveal that the project exists. Field workers of the project get "not allowed" (403).
- **Phones:** `GET /sync/removed` lists the account's own voided and erased items (90 days, 5000 each); the app forgets them only if they were sent (a voided interview only once all its audio arrived, in case it is restored). An erased item sent again is answered with the code `erased`, and the app deletes it; this is checked only once the item is known to be in one of the sender's projects (otherwise it is just an id in use).
- **An independent security review** (a separate agent, after the build) found no serious problem; its smaller findings are all fixed above: waiting analyses, void reasons kept for good (documented), tombstones per kind with the collector, recording ids waiting for deletion, a missing recordings folder, deletes only with a tombstone, voids can't be rewritten, the lead re-checked inside the transaction, a stricter static check (recordings and transcripts too, unsafe raw SQL refused, one excuse per read), only the collector's phone told, TRUNCATE refused.

### Recorded interview audio (Phase 11)
- **One recording for the whole interview.** The interview screen has one recording bar at the top (Start, Pause or Resume, Stop, a big clock); no question has a button of its own. Under it the questions are a **checklist**: a notes box, a "Done" tick and "Add a follow-up question" each.
- **Times come from what the interviewer does.** Tapping or ticking a question while recording notes where it began (`startMs`, counted from the start of the interview's recording; pauses don't count). Any order works, the first time counts, and without a recording ticking still works, only with no time. Ticking one question makes the next open one "the question being asked". If the app moved on to a question by itself and you leave it untouched within 10 seconds, its time is taken back: it was skipped, not asked.
- **An interview can't be finished, or left, while it is being recorded.** The screen says so and offers to stop the recording.
- **Why the sound survives a crash.** A normal `.m4a` file gets its index (the list of where everything is) only when the recording is stopped. If the phone dies before that, the whole hour is unreadable. `expo-audio` can't save a checkpoint or move to a new file by itself, and stopping and starting every 20 minutes would lose a moment of talk each time, and still up to 20 minutes in a crash. So the app records **raw AAC (`.aac`, "ADTS")**: each piece of about 23 thousandths of a second stands on its own, so whatever has reached the phone's storage can be read, and a cut-off costs about the last second.
  - On Stop, the app writes those same pieces, with nothing re-compressed, into a normal `.m4a` with its index **at the front**, so the dashboard can jump around in it at once (`apps/mobile/src/recording`: `adts.ts` reads, `m4a.ts` writes, `join.ts` plans).
  - Pausing, a cut-off and "Record more" can leave several raw pieces; they become **one** file, with no gap. Only a recording over 90 minutes is split, each file with its own `startMs`.
  - The raw pieces stay on the phone until the interview is finished, so a failed save can be tried again.
- **If the app was closed, or the battery died, while recording:** Home says "A recording was cut off". Opening the interview saves what there is, and "Record more" adds to it.
- **Phone calls and other apps:** on Android the app plays silence while it records, because a call takes the sound from whoever is playing; that is how it notices. The recording is paused (not stopped), the phone vibrates and the screen offers **Resume**. iPhones pause the recorder themselves, which the app notices. Unplugging headphones can pause it too.
- **The screen stays on**, and recording continues if the screen is locked or another app is opened (a "microphone in use" notification shows it). *For Google Play, a microphone service has to be declared in the Play Console; a directly installed APK needs nothing.*
- **Warnings** below 20% battery, and when there is room for less than 2 hours of recording. With room for under 15 minutes, a recording can't be started.
- **The server's side:** a recording may carry its own `startMs` (one nullable column, migration `20261217120000_recording_start`). The API puts an interview's files in order and gives every question its time on one timeline. Older interviews keep working: several files, such as takes under question 1, are shown as **parts** in the order they were recorded, and a question whose files are known gets the time of its first one.
- **In the dashboard:** one player per interview, with the questions beside it and the transcript under it. Clicking a question goes to that moment; the one being answered is highlighted. With several parts, the next starts by itself, and parts the phone hasn't sent yet say so.
- **Names:** `DW-001_2026-11-26_interview-1.m4a`, and `..._interview-1_part-2.m4a` when there are several. One download per interview: the file, or a zip (`..._interview-1_recordings.zip`) of the parts.
- **Sending long recordings:** the app's 20-second limit for a request no longer applies to audio, the file is sent from storage instead of being loaded into memory, and the API allows an upload 60 minutes to arrive (Node's own limit is 5). Nginx needs no change. A recording the server couldn't take is tried again with **Send now**.
- **After an independent security review of the uploads** (no way found around the access rules; these were fixed):
  - One account's recordings are only ever sent with that account's own sign-in. Signing out stops an upload that is running; before, the next file could have gone out with the next person's sign-in.
  - The phone counts a recording as uploaded only when FieldNotes itself says it has that very file. A Wi-Fi sign-in page also answers "OK", and the phone deletes uploaded recordings after 30 days.
  - If a raw piece can't be read any more, the recording made from it earlier is never replaced: new sound is added after it.
  - Only audio uploads may take an hour; any other request still has 5 minutes, and a refused upload is cut off at once (`apps/api/src/slow-requests.ts`). One person can send at most 3 recordings at the same time, a repeated upload replaces the one that hangs, and half-received files of uploads that died are removed after 2 hours.
  - An upload that doesn't move for 2 minutes is tried again later, after the others, so one file can't hold up the rest. Raw sound is deleted from the phone once its interview is finished, and sound files that belong to no interview are cleaned up.
  - The database rule "a recording never changes" covers the start time too.
- **What tests can't show.** The file format, the pauses, the recovery and the screens are tested on a computer (real AAC files, an interrupted file, a pretend phone, Edge playing the result). A real call, a locked screen, a killed app and a full phone are not: try them once on a real phone (checklist under "The Android app").

### Data and versioning
- **Database rules back up the API.** These rules are enforced by Postgres itself as well as by the API, so no bug or script can break them:
  - published form versions never change;
  - submissions are append-only;
  - a form has at most one draft;
  - a published version has at least one question.
- **A question id keeps its type across versions.** Publishing a version that changes the type of an id used by an earlier published version is refused (422). Its answers would otherwise mix two kinds of data under one id.
- **Timestamps:**
  - Database sessions run in UTC (the Postgres driver drops time-zone offsets).
  - `publishedAt` and the sync `serverTime` come from the database clock.
  - Client timestamps must include a time zone and fall within years 1–9999.

### Sync (Phase 2c)
- **The download cursor reaches back 60 seconds** before `since`. That covers versions whose publish committed just after the previous sync. The phone stores versions by id, so a repeat is harmless and a miss can't happen.
- **Client UUIDs are lowercased.** iOS generates them in uppercase.
- **A wrong phone clock doesn't block data.** Far-future `collectedAt` values are stored, not rejected; only impossible years are rejected.
- **Retry rules:** a `rejected` item is final, so don't resend it unchanged. A 5xx response means retry the whole batch, which is safe because the upload is idempotent.

### Submissions (Phase 2d)
- **"Newest first" means interview time** (`collectedAt`), with the id as tie-breaker. That's the order the existing indexes `(formVersionId, collectedAt)` and `(enumeratorId, collectedAt)` support. An unfiltered list has no matching index, so Postgres sorts it; add an index on `collectedAt` if the table grows large.
- **Keyset pagination with an opaque cursor** (the last row's time and id). Rows arriving meanwhile never shift or repeat pages.
- **CSV export:**
  - **Columns:** submission id, version, enumerator, collected and received times, then one column per question of the **latest published version**, labelled with that version's labels. Answers are matched by question id. A question that no longer exists in the latest version gets no column.
  - **Choice answers** are exported as their labels in the latest version, or the raw id if that version no longer has the choice. Several choices are separated by `; `, and yes/no as `yes`/`no`.
  - **Order:** oldest first.
  - **Format:** every cell is quoted, and the file starts with a UTF-8 BOM so Excel shows accents and non-Latin scripts correctly.
  - **Formula injection** (following the OWASP guidance):
    - A text cell starting with `=`, `+`, `-` or `@`, their full-width forms (`＝ ＋ － ＠`), or a tab or line break gets a leading `'`.
    - The same applies to such a character **after a `;` or a line break inside a value**. Where Windows uses `;` as the list separator (e.g. South Africa, most of Europe), Excel opens a `.csv` by splitting on `;` and ignores the commas and quotes. Text after a `;` would then start a new cell, and could run as a formula. This was found by the Phase 2 security review, using Excel on a South African system.
    - Answers to number questions stay plain numbers (e.g. `-3`), because a number can't be a formula.
  - **No browser caching:** the export is sent with `Cache-Control: no-store`, because it contains personal data.
  - **A form with no published version** returns 409.

### Sessions and refresh tokens (Phase 2e)
- **Token lifetimes:**
  - access tokens: 15 minutes (`ACCESS_TOKEN_TTL_SECONDS`, default 900);
  - refresh tokens: 30 days from their last use (`REFRESH_TOKEN_TTL_DAYS`). It's a sliding window, so a phone in regular use is never logged out by expiry.
- **The old `JWT_EXPIRES_IN_SECONDS` setting is no longer read.** It was renamed so an existing `.env` that still says 3600 can't silently keep 1-hour access tokens. You can delete that line from your `.env`.
- **Refresh tokens are 32 random bytes, stored as SHA-256 hashes.** A slow hash like argon2 protects passwords that people choose and attackers can guess; a random token can't be guessed, so a fast hash is enough.
- **Strict reuse detection:** any second use of a refresh token revokes its whole session. That includes two simultaneous refreshes from the same phone, and a retry after a lost response. There's no grace period, which is the safest choice. The cost is that a refresh whose reply was lost means logging in again; the queued interviews are kept.
- **Access tokens carry their session id (`sid`),** and every request checks that the session is still active. Logout and revocation therefore take effect immediately, not up to 15 minutes later.
- **`POST /auth/logout` uses the refresh token as its credential** (so it works even after the access token has expired), and always answers 204. It never reveals whether a token was valid.
- **All refresh failures return the same 401 message.** Reuse is logged on the server.

### Hardening and user management (Phase 2f)
- **Rate limits** are fixed windows of `RATE_LIMIT_WINDOW_MINUTES` (default 15):
  - **`/auth/login`:** at most `LOGIN_LIMIT_PER_IP` attempts per IP (default 30), plus two limits on **failed** attempts at one email:
    - `LOGIN_FAILURES_PER_EMAIL_AND_IP` (default 10) from any one IP. This stops a guesser quickly, while the real user, on another network, can still log in.
    - `LOGIN_FAILURES_PER_EMAIL` (default 50) from all IPs together. This is a ceiling against guessing spread over many IPs.
    - Each attempt is counted **when it arrives, before the password is checked**, and a successful login gives its attempt back. The security review found that the first version counted only after a failed check, so 30 guesses sent at the same moment were all checked. Now exactly 10 are.
    - A locked account doesn't answer even to the right password.
    - Limits work the same for emails that don't exist, so they reveal nothing.
  - **`/auth/refresh`:** at most `REFRESH_LIMIT_PER_IP` per IP (default 60). There's no per-email limit, because a refresh request carries no email, and reuse detection already protects the tokens.
  - **When limited:** the response is 429, with a `Retry-After` header and a message saying how long to wait.
- **Accepted trade-off: lockout by strangers.** Someone who knows an email and controls 5 or more IPs can keep that account locked by failing on purpose. The only cure is waiting, or restarting the API, which clears all counters. The per-(email, IP) limit raises that cost from 1 IP for 3 accounts to 5 IPs per account. A complete fix, such as letting devices that logged in before skip the lock, is left for later.
- **What counts as "one IP":**
  - an IPv4 address;
  - an IPv4 address seen through IPv6 (`::ffff:1.2.3.4`), counted as that same IPv4 address;
  - an IPv6 **/64 network**. One connection is usually given a whole /64, so counting each address separately would let one client dodge the limit;
  - anything that isn't an IP address shares a single bucket.
- **The counters live in the API process's memory.** That's enough for one server. With several API servers behind a load balancer, move them to Redis. At most 100,000 counters are kept: a flood of new ones first clears expired counters, then forgets the oldest, so memory can't run out.
- **Behind a reverse proxy,** set `TRUST_PROXY` to the number of proxies in front of the API (usually `1`), or to their address or subnet. Otherwise every request appears to come from the proxy. `TRUST_PROXY=true` is refused at startup: it trusts every address in the `X-Forwarded-For` header, and the client writes the first one. The review showed that this let any client choose its own IP, skip per-IP limits and, with made-up addresses, fill the server's memory until it crashed.
- **A deactivated user's login gets the same 401 as a wrong password,** so the response doesn't reveal the account state. Admins see `isActive` in `GET /users`.
- **Deactivation and password reset end every session at once.** The guard and the refresh check also look at `isActive`, as a second line of defence. Reactivating doesn't bring old sessions back; it also revokes any leftover session.
- **A login racing a reset or deactivation can't keep a session.** Checking a password takes a moment. The security review found that a login started just before a password reset could finish just after it, with a session the reset never ended. So after the password check, login re-reads the user under a shared row lock, and creates the session in that same transaction. A reset or deactivation therefore either happens first (and the login is refused) or waits until the session exists (and revokes it).
- **Password reset:** the admin chooses the new password and tells the user in person. There's no email-based reset, because field workers may have no email access.
- **At least one active ADMIN, always:**
  - An admin can't demote or deactivate themselves.
  - Changes to users run under a database lock, and the acting admin's role is checked again inside it. Two admins demoting each other at the same moment can't leave zero admins: the second request is refused because its sender is no longer an admin.
- **Environment variables are validated at startup with Zod.** A wrong or missing value stops the API with a list of problems. The messages name the variable but never print its value, because `DATABASE_URL` contains a password. Unknown variables, such as the old `JWT_EXPIRES_IN_SECONDS`, are ignored.
- **CORS:** only the origins listed in `CORS_ORIGINS` (exact `scheme://host[:port]`) get browser access. With none listed, no other website can call the API from a browser. The mobile app isn't a browser and doesn't need CORS. `*` isn't supported, on purpose.

### Background worker (Phase 3a)
- **The worker is a separate program** (`apps/worker`), not part of the API. Slow work, such as building a large export or analysing answers with AI, would otherwise hold up API requests. It would also be lost if the API restarted halfway. Jobs wait in Redis until a worker takes them, so they survive restarts of either program.
- **Plain TypeScript, not NestJS.** The worker has no HTTP routes or guards, and only a few parts, so NestJS's structure would add more to learn than it saves. This can change if the worker grows.
- **Job names and data shapes live in `packages/shared` (`jobs.ts`).** The API (which adds jobs, from Phase 3b) and the worker (which runs them) import the same definitions, so they can't drift apart.
- **The worker checks every job's data with Zod** before running it, as the API checks request bodies. Job data is written by another program, possibly an older version of it.
- **Retrying only helps with temporary problems.**
  - A failing job is tried up to 3 times in total, 5 seconds and then 10 seconds apart (`DEFAULT_JOB_OPTIONS`).
  - Data in the wrong shape, or a job name the worker doesn't know, fails at once. A retry would fail the same way.
  - Failed jobs are kept for 7 days so their errors can be read. Completed jobs are deleted after a day.
- **Jobs can run more than once.** If a worker is forced to stop, or crashes, in the middle of a job, BullMQ gives the job to a worker again later. Every job must therefore be safe to repeat (idempotent), just like sync uploads. Phase 3b and 3c jobs will be written that way.
- **Graceful shutdown:**
  - On Ctrl+C or `SIGTERM`, the worker stops taking jobs and lets running ones finish, for up to 30 seconds.
  - A second Ctrl+C, or the end of the 30 seconds, cancels them. A cancelled job goes back to the queue.
- **`WORKER_CONCURRENCY`** (default 2) is how many jobs of each queue one worker runs at once. It's low on purpose: exports and AI calls are heavy, and you can start more workers instead.
- **BullMQ 6.7.2 and ioredis 6.0.0, pinned exactly.** At the time, the newest BullMQ release was two days old. New releases get a couple of weeks before we adopt them, which guards against broken or hijacked versions.

### Exports as background jobs (Phase 3b)
- **How it works:**
  1. An admin asks for an export (`POST /forms/:id/exports`). The API records it as `QUEUED` and adds a job to Redis. It answers straight away with `202 Accepted`.
  2. The worker builds the file, while the admin's app checks `GET /exports/:id` every few seconds.
  3. Once the export is `SUCCEEDED`, `GET /exports/:id/download` returns the file.

  The old `GET /submissions/export.csv` still works for small forms. Both use the same code (`packages/shared/src/csv.ts` and `packages/db/src/exports.ts`), so they produce byte-identical files. The smoke test checks this.
- **The database moved to `packages/db`,** because the worker now reads it too. This includes the schema, the migrations (moved unchanged, so your database didn't notice) and the generated client. The API and the worker each create their own connection to it.
- **One export in progress per form.** A second request while one is `QUEUED` or `RUNNING` returns that one (200) instead of building the same file twice. A unique index on the database enforces this, so even requests arriving at the same moment create only one export.
- **Every file is one consistent snapshot.** The worker reads in a single read-only `REPEATABLE READ` transaction, so it sees the database exactly as it was when the export started. A submission arriving in the middle is neither half-included nor able to shift the batches. `snapshotAt` records that moment, so "this file has every submission received before 10:32" is exactly true.
- **Safe to run twice:**
  - The job id is the export id, so adding the same job twice queues it once.
  - A job for an export that's already finished does nothing.
  - The file is written under a temporary name and renamed when complete. A half-written file can never be downloaded.
- **Failures are always recorded:**
  - A failed try puts the export back to `QUEUED`, with the reason in `error`. The last try marks it `FAILED`.
  - If Redis is down when the export is requested, the API answers 503 within 3 seconds and marks the export `FAILED`, so the form isn't blocked.
  - The hourly housekeeping job marks any export still in progress after a day as `FAILED`. That covers a job lost some other way.
- **Files are kept for 7 days** (`EXPORT_RETENTION_DAYS`), then deleted, and the export becomes `EXPIRED`. Exports contain respondents' answers, which shouldn't pile up on a disk. An hourly job does this, along with clearing partial files left by a crash. The worker sets up its own schedule, and starting more workers doesn't create a second schedule.
- **Files live on the server's disk**, in `EXPORTS_DIR` (default `storage/exports/` in the repository, ignored by Git). The API and the worker must see the same folder, which is fine while they run on one machine. With several servers, files would move to shared object storage such as S3; only the save and read steps would change.
- **Downloads are admin-only and never cached** (`Cache-Control: no-store`). The file is found by the export's id, never by a name from the request, so a request can't reach other files.
- **`QUEUE_PREFIX`** (default `bull`, BullMQ's own default) namespaces all queue keys in Redis. The API and the worker must use the same value. The tests and the smoke test use their own.

### AI theme analysis (Phase 3c)
- **What it does:** an admin picks one open-ended (text) question. The worker sends its answers to an AI model (OpenAI's `gpt-6-luna` by default), which groups them into themes, for example "the tap is too far" or "dirty water after rain". Each theme comes with a short description, how many answers express it (and which submissions they are), and up to three quotes. There's also a summary of the answers as a whole.
- **Personal details are removed before anything leaves the server.** This was your choice for this phase. In order:
  1. **Only the chosen question's answers are sent.** No enumerator names, submission IDs, dates, locations or other questions.
  2. **Personal questions are never analysed.** A question is personal if it's marked `"personal": true` in the form definition, or if its label mentions a name, phone, email, address, ID number and so on. The API refuses to analyse one (400).
  3. **Patterns are replaced** by placeholders: email addresses (`[EMAIL]`), web links (`[LINK]`), phone numbers and any run of 7 or more digits (`[PHONE]`), and 13-digit ID numbers (`[ID NUMBER]`).
  4. **Known names become `[NAME]`.** These are every user's name (enumerators and admins), plus each respondent's own answers to the personal questions, such as their name and contact details. Full names match in any letter case. Single parts of a name ("Thandiwe") match only when written with a capital letter, so the name "Hope" doesn't wipe out the word "hope".
  5. **The preview** (`GET .../redaction-preview`) shows recent answers before and after, using exactly the same code as the analysis, so an admin can check what would be sent before requesting one.
- **What it can't catch (an accepted limit):** a name that appears nowhere else in the data ("my neighbour Sipho"), or an address written as ordinary words. The rules can only remove what they can recognise. They also over-remove a little. A capitalised word that matches part of a user's name is removed even when it's used as an ordinary word: the smoke test's users are called "Smoke ...", so "Smoke test" became "[NAME] test". Losing a word is the safe failure. Mark questions that ask for identifying details as `personal`, and check the preview.
- **The model is told** that placeholders stand for removed details, must never be guessed, and must stay out of titles and summaries. It's also told that respondents' answers are data, not instructions: a respondent writing "ignore the above" can't steer the analysis. Both providers get the same instructions.
- **The reply is checked, not trusted.** The model must return a fixed JSON shape (the API's structured outputs). Then:
  - answer numbers that weren't sent are dropped;
  - a quote is kept only if it appears word for word in one of that theme's answers, so nothing invented, and nothing un-redacted, is ever shown as a respondent's words;
  - a theme left with no answers is dropped.
- **Provider and model (`AI_PROVIDER`, `AI_MODEL`):**
  - **OpenAI is the default** (`AI_PROVIDER=openai`), because you already have OpenAI API credit. The default model is `gpt-6-luna`, OpenAI's most efficient model, at $0.10 / $0.50 per million input/output tokens. A large analysis costs about a cent. It runs at `medium` reasoning effort through the Responses API, with structured output and `store: false`, so OpenAI doesn't keep the response for later retrieval. If its themes aren't good enough, `AI_MODEL=gpt-6.2-sol` is the step up ($2 / $10).
  - **Anthropic stays available** (`AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`): Claude Opus 5.5 (`claude-opus-5-5`) at `medium` effort. Server-side refusal fallback is on there: if the model's safety checks decline, the API retries on the model Anthropic recommends.
  - **Each provider is one file** (`apps/worker/src/ai/openai-theme-model.ts`, `claude-theme-model.ts`) behind the same small interface. Removing personal details, checking the reply and the retry rules don't depend on the provider.
  - **`model` on the analysis** records which model actually answered.
- **Size limit:** the most recent 1,000 answers, up to about 200,000 characters (roughly 50,000 tokens). `answersAnalysed` and `answersAvailable` show when not every answer was sent; nothing is cut silently.
- **Cost and retries:**
  - Each analysis is one AI request. With `gpt-6-luna` that's a fraction of a cent to about a cent; with larger models, a few cents to a few tens of cents. Tokens used are stored on the analysis.
  - Only temporary failures are retried (rate limits, server errors, network). A refusal, bad credentials, an invalid request or an OpenAI account with no credit left (`insufficient_quota`) fail at once, so they aren't paid for three times.
  - The SDK's own retries are off, because BullMQ's backoff does the retrying.
- **One analysis in progress per question,** enforced by a unique index, as for exports. Answers are read from one database snapshot; the AI call happens afterwards, outside the transaction.
- **Without a key** everything else works. The worker logs the provider and model at startup, and warns if the key is missing. An analysis then fails with "Set OPENAI_API_KEY in .env". `pnpm ai:check` sends six made-up answers (never your data) to confirm a key works.
- **Tests never call the real AI.** The analysis job is tested with a fake model. Both provider clients are tested through their real SDKs with a fake network, so the tests see the exact request each would send.
- **Data protection:** both OpenAI and Anthropic say they don't train models on API data by default. Removing details first still keeps what's sent as small as possible. Check that this use matches the consent respondents gave.
- **Partial-index conditions in `schema.prisma`** are written exactly as Postgres stores them (`status = ANY (ARRAY[...])`). Written any other way, Prisma always sees a difference and keeps proposing to drop and recreate the index.

### Web dashboard: signing in (Phase 3d)
- **Next.js 16** (App Router) in `apps/web`, on port 3001. The API keeps port 3000.
- **The browser never holds a token.** When an admin signs in:
  1. The web server calls the API itself.
  2. It keeps the access and refresh tokens in **Redis**, under a random session ID.
  3. It gives the browser only that ID, in a cookie that is `httpOnly` (page scripts can't read it), `SameSite=Lax` (other sites can't send it with their forms) and `Secure` in production (HTTPS only).

  So even a malicious script in a page couldn't steal a token. Only a hash of the ID is used as the Redis key, so whoever reads Redis can't turn a key back into a working cookie. The smoke test checks that the cookie isn't a token and that no token appears in the page.
- **The browser talks only to the web server, never to the API** (the "backend for frontend" pattern). That's why `CORS_ORIGINS` stays empty: no browser needs to call the API directly, so the strictest setting holds.
- **Token refresh is locked.**
  - Refresh tokens work once, and a second use ends the session, as a theft alarm (Phase 2e).
  - A browser easily sends several requests at once: two tabs, or prefetched links. Each may find the 15-minute access token expired.
  - So refreshing takes a lock in Redis: one request refreshes, and the others wait and use the new token. Because the lock is in Redis, this also works with several web servers. The tests prove both cases.
- **Every page checks the session with the API (`GET /me`).** A deactivated or demoted admin is out on their next click. The quick cookie check in `proxy.ts` only saves a round trip; the Next.js docs warn not to rely on it alone.
- **Only admins.** An enumerator who signs in is turned away, and the session the API created for them is ended at once.
- **Plain HTML forms** post to `/auth/login` and `/auth/logout`. They work without JavaScript, and the password never passes through page scripts.
  - Both handlers refuse posts whose `Origin` isn't this site, which stops cross-site request forgery: a hidden form on another site can't sign anyone in or out.
  - The `next` address after sign-in must be a path on this site, so `?next=//evil.example` can't send a freshly signed-in admin elsewhere.
  - The login page shows only known error messages, chosen by a code in the URL, so the URL can't inject text.
- **Redirects keep the browser on the address it used.** The smoke test found that Next.js's redirect helper built full URLs with the server's own name, `localhost`. A browser that had opened `127.0.0.1` would have been sent to a "different site", where its session cookie doesn't exist, and so straight back to the login page. Route handlers now send relative redirects; the proxy, which needs a full URL, uses the browser's own `Host` header.
- **Security headers:** no framing by other sites (`X-Frame-Options: DENY`, `frame-ancestors 'none'`), `nosniff`, a same-origin referrer policy, no `X-Powered-By`, and pages marked `noindex`. A full Content-Security-Policy, which needs per-request nonces with Next.js, is left for later.
- **Known limit: rate limits see the web server's address.** The API counts login attempts per IP, and all dashboard sign-ins now come from the web server. Someone guessing passwords through the dashboard therefore uses up the same allowance as real admins, and can lock an admin out of the dashboard for 15 minutes (the per-email-and-IP limit). In production, put the web server behind a reverse proxy, and let the API trust the client address the web server forwards (`TRUST_PROXY` set to the web server's address). Until then, it's an accepted trade-off for a dashboard with few admins. **Fixed in Phase 8:** the dashboard now passes the visitor's address on to the API (see "Production deployment (Phase 8)").
- **Settings** (all optional): `API_URL` (default `http://127.0.0.1:<API_PORT>`), `COOKIE_SECURE`, `WEB_SESSION_PREFIX`. They're read from the same root `.env`, and only on the server: none of them is sent to the browser.

### Web dashboard: the form builder (Phase 3e)
- **Pages:**
  - **Forms** lists every form.
  - **New form** takes a title and a description.
  - **The form page** shows every version. While a draft exists it shows the **editor**; otherwise it lists the published questions, with a button to start a new draft (a copy of the latest version).
- **The editor runs in the browser** (a React client component), because adding, moving and removing questions should be instant. It checks the draft with the **same Zod rules as the API**, imported from `@fieldnotes/shared`, and with the same version-compatibility check. Mistakes show next to the field before anything is sent. The API still checks everything again: the browser's check is a convenience, the API's is the rule.
- **Stable ids, enforced in the editor:**
  - A new question's id is made from its text ("Household size" becomes `household_size`), made unique, and follows the text until you edit it by hand.
  - Once a version with that id is published, the id and the answer type are locked: answers are stored under the id, and its type can't change (Phase 2a). The same goes for published choice ids. Their labels can still be reworded.
- **Publishing asks for confirmation.** A published version never changes; changes go into a new draft. Leaving the page with unsaved changes asks too.
- **Saving uses Next.js server actions:** functions the page calls that run on the web server. Each one is a public endpoint in disguise, so each one checks the session itself, and every argument is validated (a made-up form id or version never reaches the API). Next.js also refuses server-action calls from other sites (an Origin check). The API's own messages, such as "Version 1 cannot be published", are shown as they come, with field problems placed next to their fields.
- **Choice and question removal is allowed,** as the API allows it. Old answers keep their ids, and the CSV export shows a choice that no longer exists by its id.
- **Tests:**
  - Unit tests cover the editor logic (ids, locks, validation, type switching) and the server commands (argument checks, API errors, ended sessions).
  - The browser test in `apps/web/e2e` runs in `pnpm smoke`. It isn't part of CI, because that would need a browser download on every run.
  - Breaking the editor's automatic ids makes the browser test fail, which shows it really exercises the page.

### Web dashboard: data, exports and AI themes (Phase 3f)
- **Each form has tabs:** Questions, Submissions, Exports and AI themes. **Submissions** in the top menu lists every form's interviews, with a form filter.
- **Submissions:**
  - 25 per page, newest first.
  - "Next page" passes on the API's cursor (Phase 2d), so pages never shift while new interviews arrive.
  - One submission shows each answer next to its question, **worded as in the version the enumerator used**.
  - Answers are shown by the same shared function the CSV export uses (`formatAnswer`), so choices appear as their labels and yes/no as words, exactly as in the file.
- **Exports:**
  - "Export CSV" starts a background export. If one is already in progress for the form, you get that one.
  - The list shows status, rows, size and expiry, and **updates by itself every 3 seconds** while something is in progress.
  - **Downloads go through the web server** (`/exports/:id/download`), because the browser never talks to the API. The web server checks the session and that the user is an admin, asks the API with the session's token, and **streams** the file on without holding it in memory. It sends `Cache-Control: no-store`, so the browser doesn't keep a copy of personal data. Made-up ids are refused before the API is asked.
- **AI themes:**
  - The page lists the form's text questions. Personal ones are shown as "never sent".
  - **Preview and analyse** shows the 10 most recent answers side by side: as collected, and exactly as they would be sent. It uses the same code as the analysis, with a count of what was removed.
  - **Opening the preview sends nothing.** "Run the analysis" asks for confirmation (it's a paid request), then opens the analysis, which updates by itself until the themes arrive.
  - Each theme shows its answer count, its checked quotes, and links to the submissions behind it.
  - A note reminds that themes are suggestions to check, not facts.
- **The buttons are server actions,** like the form builder's: each checks the session and its arguments, and shows the API's own message when it refuses (for example a personal question, or "no answers yet").
- **Tests:**
  - Unit tests cover the download pass-through, byte for byte including Excel's byte order mark: it passes on only the safe headers, never caches, and refuses non-admins without asking the API. They also cover the export and analysis requests.
  - The browser test covers the whole flow in Edge.
  - Removing the auto-refresh did **not** fail the browser test: with one row, the worker finishes before the page needs to refresh. So the auto-refresh has its own test, in a simulated browser (jsdom) with a fake clock. It checks that refreshing happens while something is in progress, stops afterwards, and never starts when idle.

### Web dashboard: users (Phase 3g)
- **Users** lists every account: active first, then by role and name, with "(you)" next to your own.
  - **New user** takes a name, an email, a role and a first password.
  - **A user's page** changes name and role, sets a new password, and deactivates or reactivates the account.
- **Generated passwords:**
  - "Generate" makes a 16-character password in the admin's browser, from the browser's cryptographic random numbers. Letters and digits that are easy to confuse (0/O, 1/l/I) are left out, and it's shown in groups of four (`aB3d-Ef4g-…`) because it'll be read out or typed on a phone.
  - Every character is equally likely: bytes that would favour some characters are skipped (no "modulo bias"), and a test checks this.
  - The password is shown as text on purpose: the admin hands it to the person directly, since field workers may have no email, and there is no self-service reset.
- **The admin rules stay with the API** (Phase 2f): you can't remove your own ADMIN role or deactivate yourself, and there's always at least one active admin. The dashboard simply doesn't offer what the API would refuse on your own page, and shows the API's message for anything else, such as the last active admin.
- **What each change does:**
  - A new password ends all of that user's sessions.
  - Deactivating ends them at once, and their login then gets the same "Wrong email or password" as a wrong password, so it reveals nothing.
  - Reactivating lets them sign in again, but old sessions stay ended.
- **The browser test checks the other side.** In a second, separate browser it signs in as the new enumerator after each step:
  1. With the first password: accepted, but turned away from the dashboard as a non-admin.
  2. With the old password after a reset: refused.
  3. With the right password after deactivation: refused.
  4. After reactivation: accepted again.

### Mobile app: sign-in (Phase 4a)
- **Expo SDK 58** (React Native 0.88, Expo Router), in `apps/mobile`. You try it with **Expo Go** on your phone, which needs no app build. The SDK version is pinned to the one Expo Go runs. Expo's own `expo install` chose the matching versions of the other Expo packages.
- **The phone talks to the API directly.** Phones aren't browsers, so CORS doesn't apply; the web dashboard's server is not involved. The server address is typed on the sign-in screen, e.g. `192.168.1.20:3000`, which becomes `http://192.168.1.20:3000`, because a phone reaches your computer by its network address, not `localhost`. It's **filled in automatically**:
  - `EXPO_PUBLIC_API_URL`, if the app is built with one;
  - otherwise, while developing, Expo's own address for this computer (`hostUri`, the one in the QR code), with the API's port from `API_PORT` in `.env`. `app.config.ts` copies only that port into the app; nothing else from `.env` may go there, because it would end up inside the app;
  - left empty through Expo's tunnel, which carries only the app's code.
- **Offline-first session:**
  - Signing in needs a connection once.
  - After that the app opens signed in **without any network**: the session is kept on the phone.
  - Tokens are refreshed only when the app actually talks to the server.
  - **Being offline never signs you out.** Only the server saying the session is over (deactivated, password reset, signed out elsewhere) does; the phone then forgets the tokens.
  - Signing out also works offline: the phone forgets the session, and the server session simply expires.
- **Tokens are kept in the phone's secure store** (`expo-secure-store`: iOS Keychain, Android Keystore). The operating system encrypts them, only this app can read them, and they're kept out of backups ("this device only"). The web build has no secure store, so it keeps the session in memory only and forgets it on reload.
- **One refresh at a time** (single-flight): requests that need a new token at the same moment share one refresh, so the API's one-use refresh tokens never trip its theft alarm. One phone is one process, so a shared promise is enough, unlike the dashboard, which needed a Redis lock.
- **Errors in plain words.** "Can't reach the server…" covers no signal, a wrong address or the server being down; server errors (5xx) count as "try again later". "Wrong email or password." and "Too many attempts…" mean what they say.
- **Who can sign in:** enumerators, and admins too, since the sync API allows both.
- **Tests:**
  - The session logic (unit tests): signed in after a restart with no network, a single refresh for many requests, offline never signing out, an ended session forgetting the tokens, a damaged stored session being discarded.
  - The screens, in a **real browser**: `pnpm smoke` builds the app for the web, serves it, lets its origin through the API's CORS (only in the smoke test), and drives it in Edge at phone size. The test tries a wrong address, then a wrong password, signs in, and signs out.
  - Real phones aren't tested automatically. Use Expo Go to try it.
- **Portability:** request time limits use `AbortController` with a timer, not `AbortSignal.timeout()`, which not every phone's JavaScript engine has.
- **Getting a phone signed in (added after the first try on a real phone):**
  - **The API listens on every network interface:** it calls `app.listen(port, "::")`, which covers IPv6 and IPv4 (`0.0.0.0`). This can be restricted with `API_HOST`. At startup it prints the address(es) phones should use.
  - **CORS can't block the app:** it's a browser rule, and a phone app isn't a browser. Only the app's web build, used in `pnpm smoke`, needs a CORS entry.
  - **The app's API address** can be set with `EXPO_PUBLIC_API_URL` in the root `.env` (passed on by `app.config.ts`). Otherwise it's this computer's Wi-Fi address with `API_PORT`. It's never `localhost`.
  - **The two kinds of sign-in failure now look different.** "Can't reach the server" means nothing answered at the address shown. "Wrong email or password" means the server at that address answered no. Only a 401 counts as a wrong password; any other refusal shows the server's own message.
  - **`pnpm seed:dev` creates a test enumerator** (`enumerator@example.com`) with a random password, printed once. Running it again sets a new password and ends that account's old sessions.
    - It only writes to a database on this computer (`localhost`, `127.0.0.1`, `::1`). Anything else is refused before connecting, and the refusal doesn't print the URL's password.
    - It won't touch the account if that email belongs to an admin.

### Mobile app: forms on the phone (Phase 4b)
- **Forms are stored on the phone** in SQLite (`expo-sqlite`, the database built into every phone), in `fieldnotes.db`. The home screen lists them and opening one shows its questions, **with no connection at all**.
- **Updating:**
  - The app checks for new forms each time it opens signed in, and when "Update forms" is tapped.
  - It asks only for what was published since the last time, using the **server's own clock** from the previous answer. The phone's clock may be wrong.
  - The server may send a version again (its 60-second overlap, Phase 2c). Versions are stored by id and never change, so a repeat is simply ignored.
  - The sync position moves forward only after the new versions are saved, so an interrupted update just asks again next time.
- **Older versions are kept,** because an interview started on version 1 must still be finishable after version 2 arrives (Phase 4c). The list shows each form at its latest version.
- **One server's forms never mix with another's:** if the phone signs in to a different server, the old server's forms and sync position are cleared first.
- **Offline is normal, not an error:** the list stays, and the app says "Offline: can't reach the server. Forms downloaded … They work without a connection." If the server ends the session (deactivated, password reset), the phone signs out.
- **The tables have a version number** (`PRAGMA user_version`). Each change to them in a later app version is a new step that runs once, inside a transaction with its version bump, so updating the app never loses what's on the phone. A database from a *newer* app version is refused rather than misread.
- **The web build** (used by `pnpm smoke`) runs SQLite as WebAssembly. That needs two headers that let the browser use shared memory (`Cross-Origin-Embedder-Policy: credentialless`, `Cross-Origin-Opener-Policy: same-origin`): `metro.config.js` sends them for the web dev server, and `scripts/serve-web.mjs` for the test server. Phones don't need them.
- **Tests:**
  - The storage code runs its **real SQL in Node's built-in SQLite**: the app's database code depends on a small interface, which `expo-sqlite` provides on phones and `node:sqlite` provides in tests. The tests cover the table setup, versions stored once, latest-per-form, the sync position, the overlap, a failed sync, and switching servers. Three deliberate bugs were all caught: ignoring the position, keeping another server's forms, and using the phone's clock.
  - The browser test signs in, sees the smoke form downloaded, opens its questions, goes back, then switches the browser **offline** and checks the forms stay with the offline message.
  - It also found a real navigation bug: going back from a form opened a *second* home screen on top of the first, which on a phone would pile up with every round trip. "‹ Forms" now goes back instead.

### Mobile app: accounts, interviews and sending (Phase 4c-4e)
- **Creating an account in the app needs a join code.** The choice was between open sign-up, admin approval and a join code. Open sign-up would let anyone who can reach the server read the forms and send fake answers. Approval makes people wait. A **join code** is low-friction and keeps strangers out:
  - An admin turns sign-up on under **Users** in the dashboard and shares the code (e.g. `K7MP-Q2XR`) with the field team.
  - **New code** stops the old one at once, and **Turn off sign-up** stops new accounts. Either way, accounts already created keep working.
  - The code is 8 characters from 31 that can't be confused (no `0/O`, `1/I/L`): about 850 billion possibilities. It works in lower case, and with or without the dash.
  - Sign-up only ever creates an **ENUMERATOR**. A `role` sent along is ignored, so nobody can make themselves an admin.
  - Each IP gets 10 tries per 15 minutes (`JOIN_LIMIT_PER_IP`), right or wrong, so the code can't be guessed by trying many. It's compared in constant time, and a wrong code is refused before any password-hashing work.
  - If an admin replaces the code while someone is signing up, the sign-up re-checks the code under a database lock, so no account is created with a code that just stopped working.
  - One code at a time: a database rule allows only one row, with an 8-32 character upper-case code.
  - `POST /auth/register` still only creates the **first admin**.
- **Interviews are always saved on the phone first** (SQLite table `interviews`). Each goes `draft` -> `queued` -> `sent`, or ends up `rejected`. Nothing depends on a signal.
  - **Drafts save as you type** (about 0.3 seconds after each change, and when you leave the screen). Leave, and continue later from **Not finished** on the home screen.
  - **Finish** checks the answers with **the same code the server uses** (`validateAnswers` in `packages/shared`). The problems show at once, next to each question, even offline, e.g. `"Household size" must be a number`. Once you've tried to finish, they update as you fix them.
  - Only real answers are sent: blank ones are left out and text is trimmed. A number box keeps what you typed while you type, so "2." on the way to "2.5" isn't lost. "2,5" counts as 2.5.
  - **The id is made on the phone when the interview starts** (`expo-crypto`, a random UUID). It becomes the submission's id on the server. Sending twice (e.g. the answer got lost on a bad line) never stores it twice: the server answers `duplicate`, which the phone counts as sent.
  - A **draft can be deleted** (after a confirmation). Finished interviews can't be changed or deleted on the phone: they're waiting to be sent.
- **Sending happens by itself:** right after you finish, when the app opens or comes back on screen, and every 3 minutes while something is waiting. **Send now** and pull-to-refresh send at once.
  - **One send at a time:** a second request waits for the run in progress.
  - **Batches** stay within the server's limits: at most 100 interviews, and under 1 MB measured in real UTF-8 bytes. If the server still answers "too large", the batch is split in half and tried again. An interview too large on its own is marked, so it can't block the rest.
  - **Each interview gets the server's own answer.** `created` or `duplicate` means sent. `rejected` keeps the server's reasons and shows the interview under **Needs fixing**, where it can be edited and finished again. If the server already holds that id with other content (`id_conflict`), finishing again gives it a new id.
  - **Offline mid-way:** what was sent stays sent, and the rest waits. Trying again is always safe.
- **Several accounts on one phone:** each sees and sends only their own interviews. Signing out with unsent work shows a warning first. The work stays on the phone and is sent when that account signs in again; the home screen tells other accounts it's there.
- **Switching server never loses work.** Forms now record which server they came from, and the list shows only the current server's forms. Versions that an unsent interview still needs are kept; the rest are removed. (Phase 4b cleared everything.)
- **Sent interviews are kept for 30 days**, so the count can be shown, and are then deleted from the phone. The server has them.
- **Polish:**
  - The server address is remembered after the first sign-in, for the installed app.
  - Forms update when the app comes back on screen.
  - Pull-to-refresh.
  - Dark mode on Android (`expo-system-ui`).
  - Screen-reader labels on every control and choice.
- **The installable app (APK)** is built by **EAS Build** (`apps/mobile/eas.json`, profile `preview`; `pnpm mobile:apk`). The CLI is pinned to `eas-cli@27.5.0`, released more than two weeks ago.
  - **Plain `http://` is allowed** (`usesCleartextTraffic`, through `expo-build-properties`). Installed Android apps block it by default, and a server on your Wi-Fi has no HTTPS certificate. For a real deployment, put the API behind HTTPS and turn this off.
  - **Android backup is off** (`allowBackup: false`). The phone's database holds people's answers, and Android's cloud backup would otherwise copy it off the phone.
  - **Checked locally** with `expo prebuild`: the generated Android manifest has `usesCleartextTraffic="true"`. The generated project was then deleted, and `android/` and `ios/` are now in `.gitignore`. The cloud build itself needs your Expo account, so it hasn't been run here.
- **The Expo Go crash** ("undefined is not a function" in `server-address.ts`) had a simple cause. When `EXPO_PUBLIC_API_URL` wasn't set, `app.config.ts` put `apiUrl: null` in the app's settings, and **Expo turned that `null` into `{}`** on the phone. The code then called `.trim()` on an object.
  - Now the value is left out when it isn't set.
  - The pre-fill ignores anything that isn't text, and can never stop the app from opening.
  - `npx expo config` confirms the fix: with no variable, there is no `apiUrl` setting.
- **Tests:**
  - **API:** 10 for sign-up. They cover that sign-up is off at first, the right code typed any way, never creating an admin, wrong and replaced codes, turning sign-up off, a taken email, invalid details, the rate limit, the admin-only routes, and the one-row rule.
  - **Phone:** interviews and sending run their real SQL in Node. The tests cover drafts, the finishing checks, trimming, deleting, separate accounts, sent, duplicate, refused-then-fixed, a new id after `id_conflict`, going offline mid-way, an ended session, splitting on "too large", batch sizes in UTF-8 bytes, the 30-day cleanup, switching server, and upgrading a phone's database from schema 1. Sign-up in the app has its own tests.
  - **Dashboard:** unit tests for the sign-up buttons.
  - **Browser tests:** `pnpm smoke` turns sign-up on and off in the dashboard. On the phone build it creates an account and fills in interviews: a mistake caught, one finished offline, a draft continued and deleted, the sign-out warning. Then it sends them, and checks as the admin that both arrived.
  - **Deliberate bugs:** four were planted and all four caught: accepting any join code, marking refused interviews as sent, finishing without the checks, and deleting the forms an unsent interview needs.
  - **Real bugs the browser test found, now fixed:**
    - A draft left straight after typing showed "0 answers" on the home screen. It was saved, but the list wasn't refreshed. Leaving now saves first and refreshes the list, including with Android's back button.
    - Sign-up's password box was announced as "Password" instead of "Choose a password". Boxes were labelled by pointing at an element id, and the hidden sign-in screen underneath has the same ids. They're now labelled directly.
    - An older dashboard test read a generated password before it appeared, on a slow machine. It now waits for it.

### Research projects (Phase 5)
- **The model:**
  - **Project** (name, description, created).
  - **ProjectMember** (project, account, role `OWNER` or `COLLECTOR`), one row per pair. The words people see are **research lead** and **field worker**.
  - Forms belong to a project. Versions, submissions, exports and analyses belong to it through their form, so they have no project column that could disagree with their form's.
  - Each project has its own join code.
  - Accounts are global and have **no role**. The only account-level flag is **platform owner**.
- **The platform owner runs the server, not the research.** They manage accounts (create, rename, deactivate, reset passwords) and may always start projects. They get **no access to any project's data** by being platform owner: they see a project only if they are a member, like anyone else (tested).
  - **The independent review found a loophole:** a password reset would let them sign in as a research lead. Resets are now allowed only for accounts whose every project the platform owner also leads (or accounts in no project).
  - **The cost:** a research lead of another project who forgets their password needs the server's operator, someone with database access. Isolation was chosen over convenience.
  - *Later:* Phase 9 let the platform owner reset anyone (recorded); **Phase 9g removed all of it** (see "What the platform owner can and cannot do (Phase 9g)").
- **Who becomes platform owner:** the first account, or, when `PLATFORM_OWNER_EMAIL` is set, only the account registered with that email. Set it on a server open to the internet before starting it, so a stranger who signs up first gets nothing special.
- **Anyone can create an account** (`POST /auth/register`, 10 per IP per 15 minutes, `REGISTER_LIMIT_PER_IP`). A new account sees nothing until it joins a project.
  - **Starting projects** is controlled by `LEAD_SIGNUP`: **`closed` by default** (only the platform owner), or `open` (anyone). A public server isn't open to anyone running their own studies on it unless you decide so.
  - A taken email gets a 409. That does reveal the email has an account, but it's rate limited, and a sign-up form must say why it failed: an accepted trade-off.
- **Joining:**
  - `POST /projects/join {code}` makes you a field worker. Someone already in the project keeps their role, so a research lead is never demoted by using a code.
  - Codes are unique across projects (a code names its project) and use the same alphabet as before.
  - Tries are limited per IP **and** per account (10 per 15 minutes, `JOIN_LIMIT_PER_IP`).
  - The project row is read with a lock, so a code replaced at that moment can't let someone in.
  - Two joins at the same moment make one membership, not an error.
- **Team rules:**
  - A project always keeps **at least one active research lead**: deactivated accounts don't count.
  - Member changes lock the project's row, and the acting lead is re-checked inside the lock: two leads demoting each other at the same moment can't leave zero (tested by holding the lock).
  - **Removing someone replaces the join code** (if joining is on). Otherwise the removed person could simply rejoin with the code they know, which the review spotted. The rest of the team gets the new code from the Team page.
  - Their submissions stay, as the project's data.
- **Two locks on every project route** (`/projects/:projectId/...`):
  1. **`AccessGuard`** reads the caller's membership of that project fresh from the database on every request, so a removal or demotion takes effect at once. Non-members get **404**, the same as for a project that doesn't exist, so ids can't be probed. Members with the wrong role get **403**.
  2. **Every query** in the services is limited to that project id (`findFirst({ id, projectId })`, never `findUnique({ id })`). A real id from another project is "not found" even through a project you do belong to.

  Either lock alone would stop the attacks in the tests. Both are there, and both are tested separately.
- **Field workers see only their own submissions.** The filter that limits it sits inside an `AND`, so query filters can only narrow it, never widen it (asking for someone else's `enumeratorId` gives nothing).
  - The dashboard shows a field worker the questions of their submission through `/sync/forms`, the same published versions their phone downloads. Forms themselves stay a research-lead page.
- **Sync across projects:**
  - `GET /sync/forms` sends the forms of every project the account belongs to, each with its `projectId`, plus the list of projects with the account's role in each.
  - A project **joined since the last sync is sent in full**, because its older versions never reached that phone. This is decided by when the membership was created, on the database's clock.
  - **Uploads:** a form version of a project you're not in is treated exactly like one that doesn't exist (`unknown_form_version`), and nothing is stored.
  - **One message for a taken submission id:** "already in use", never "used by someone else". The review showed the old wording confirmed that a random id existed in another project.
- **The app with several projects:**
  - The phone stores the project list from every sync, and shows each project's forms under its name with the account's role.
  - A project the account left disappears with its forms. Forms that unsent interviews still need are kept.
  - Upgrading the app resets the forms sync position once, so forms downloaded before projects existed learn their project.
- **The migration** (`20261124180000_projects`) was written by hand around `prisma migrate diff`'s structure. It runs in one transaction: add the tables and columns, move the data, then make `Form.projectId` required and drop the old role and join code. On an empty database it creates no project. It's tested on old-shape data, checking that everything lands in the default project with nothing lost, and on a fresh database. A drift check compares the whole migration history with `schema.prisma`. The review noticed it could make a deactivated admin the platform owner; it now prefers active admins (tested).
- **The dashboard:**
  - Any account signs in, or creates an account at `/signup`.
  - Project pages live under `/projects/[projectId]/...`. Each one checks membership through the API (`requireProject` / `requireLead`).
  - Server actions take the project id as an argument and check it, like every other argument. The API still decides.
  - The project switcher is navigation only.
  - "Users" became **Accounts**, for the platform owner.
- **Tests:**
  - **Isolation** (`apps/api/test/isolation.e2e.test.ts`): two projects. A's research lead and field worker try every project route against B's real ids, through B's address (404 everywhere, B unchanged) and through A's own address (404, lists never include B). This covers forms, versions, submissions, the CSV export, exports, analyses, join codes, members and sync uploads.
  - **Projects and the migration** have their own test files (`projects.e2e.test.ts`, `projects-migration.e2e.test.ts`). So do the review's findings (`review-fixes.e2e.test.ts`).
  - **Mutation checks** (`apps/api/scripts/mutation-check.mjs`): each access check is removed in turn, and the script confirms a test fails. **31 of 31 are caught**: the guard's membership, role and platform-owner checks; every query's project filter; the field worker's own-submissions limit; the lead-only routes; LEAD_SIGNUP; the last-lead rule; and the review fixes.
  - **`pnpm smoke`** uses two projects with two research leads, and checks over HTTP and in the dashboard that they can't see each other's data.
  - **A real bug the browser test found:** right after creating a project, the switcher in the top bar didn't list it. The top bar is a layout that Next.js keeps between pages, so it still showed the old list. Every successful project action now tells Next.js to rebuild it (`revalidatePath('/', 'layout')`).
- **Independent security review** (a separate reviewer, read-only): no high-severity issues. Fixed and tested:
  - Password resets reaching into other projects, and resets not re-checking the acting owner under the lock.
  - A removed member rejoining with the old code.
  - The submission-id wording.
  - Deactivated leads counting as the last lead.
  - The migration choosing a deactivated admin.
  - Whoever signs up first becoming platform owner (`PLATFORM_OWNER_EMAIL`).
  - Two simultaneous joins failing.

  Accepted and documented: a taken email is revealed at sign-up (rate limited), and rate limits are kept in memory per API process, as since Phase 2f.

### The mobile app's design (Phase 11)
- The design plan is [apps/mobile/DESIGN.md](apps/mobile/DESIGN.md): the list of screens, navigation, and the **design tokens** (named sizes and colours every screen uses, in `src/ui/tokens.ts`, so nothing is made up per screen).
- **Four tabs** at the bottom (Home, Participants, Sync, Account) and a **menu** for rarer actions (Update forms, Join a project, About, Sign out). Home shows only a greeting, one sync line and a card per project with one button.
- One main button per screen; what deletes something is red, apart from the rest, and asks first.
- Every button is at least 48 points high and wide, and every text colour has a contrast of at least 4.5:1 in light and dark (a test checks both).
- **Pictures of every screen:** `pnpm --filter @fieldnotes/mobile screens` builds the app for the web and photographs about 50 screens each in light, dark and extra-large text, into `apps/mobile/test-results/screens`. It uses a made-up server inside the test: no data, no account.
- In the app, a **survey** is a form you fill in and an **interview** is a recorded conversation. Before, both were called interviews.

### Participants, consent and recorded interviews (Phase 6)
- **Participants, not names.** A participant is a code, `PREFIX-NNN` (`TO-001`). Each field worker has their own **prefix** in a project, set by the research lead on the Team page (unique in the project, 1-6 letters or digits). No names are stored.
  - The phone counts the numbers itself, so participants can be added offline. It starts after the highest number the server knows for that prefix (sent with `GET /sync/forms`), and after the phone's own. On a new or reset phone, `GET /sync/participants` brings back the account's participants, so codes aren't given out twice.
  - The server checks the prefix is the sender's own, and refuses a code already taken (`code_taken`).
- **Consent first.** A participant can't exist without a consent date. Whether they agreed to be **audio-recorded** is stored separately, with an optional note ("signed form"). An interview with recordings for someone who didn't agree is refused (`no_recording_consent`); a notes-only interview is fine.
- **Participants never change** once sent (a database trigger refuses updates and deletes, like submissions). A mistake is a new participant plus a note to the research lead.
- **Two kinds of form**, fixed when the form is created: **survey** (the forms so far) and **interview guide**. A guide holds open questions only (long text), checked when it is published. A form's kind can never change (trigger).
- **Surveys for a participant:** a submission may name a participant (`participantId`). It must be in the same project as the form (checked by the API and by a trigger), and a field worker may only use their own participants. Research leads may use any in their project.
  - Projects where a field worker has **no prefix** keep working as before: the app lists the surveys to fill in on their own. With a prefix, work starts from a participant.
- **Recorded interviews** follow a guide version. Each **entry** is a guide question asked, or a **follow-up** added on the spot (its `parentKey` is the entry it follows), with the field worker's typed notes. New interviews have one recording with a start time per entry (`startMs`); see "Recorded interview audio (Phase 11)".
  - On finishing, guide questions with nothing (no recording, notes or follow-up) are left out as "not asked".
  - The interview's details are sent first (`POST /sync/interviews`, small), then each audio file on its own (`PUT /sync/recordings/:id`, the raw bytes).
  - **Each file is checked:** the interview says each recording's size and SHA-256 (a fingerprint of the exact bytes). The upload is counted as it arrives and refused past the size (413), and kept only if the fingerprint matches (422). It is written to a temporary file and renamed into place, so a half-received file is never served. Only the interviewer, still a member of the project, may upload it. Uploading again is harmless.
  - Interviews never change once sent; a recording may only gain its upload time, once (trigger).
  - Files are stored in `RECORDINGS_DIR` (default `storage/recordings/`, ignored by Git), outside the database. **Back that folder up with the database.**
- **Listening in the dashboard:** the participant's page shows consent, surveys and interviews; each interview has one player with its questions beside it. Audio streams through the web server (the browser still never talks to the API), with `Range` passed on so you can skip around, and is never cached.
- **Downloading recordings** (for transcribing with other tools): one link per interview, for the file or, when there are several, a zip of them.
  - The API makes the names (shared rules in `packages/shared`), so the dashboard and the zip always agree. Parts without a `startMs` are put in the order of their questions, then of their ids: the app gives recordings time-ordered ids (UUID v7). Recordings made before that have random ids, so takes of the same question may not follow recording order.
  - The zip is built by the API as it is sent (stored, not compressed: audio is already compressed), so a long interview doesn't fill the server's memory. It has the same two locks as every project route (in the isolation test, and two more mutation checks: 44 in all).
- **Listening back on the phone:** play/pause, 10 s back or forward, and from any question's time, in the recording bar.
- **Who sees what:** research leads see every participant of their project; field workers only their own (list, page, audio). Project isolation works as in Phase 5: both locks, on every new route.
- **On the phone:**
  - Recording uses `expo-audio`: one channel, AAC at 64 kbit/s, about 30 MB an hour, written into the app's own folder from the first second.
  - Sending, in order: participants, surveys, recorded interviews, then audio files one at a time. Everything has an id made on the phone, so every step can be repeated safely.
  - Sent interviews whose audio is all uploaded leave the phone after 30 days, files included. Ones with a refused file stay.
  - The web build (for testing) records in the browser's memory, so a recording there must be sent before the page is reloaded.
- **Automatic transcription is not built** (the user's decision): recordings are downloaded, transcribed with other tools, and the transcripts brought back (Phase 7).
- **Tests:** `apps/api/test/participants.e2e.test.ts` (prefixes, consent, surveys, guides, interviews, start times, uploads, playback with ranges, who sees what, database rules, isolation). Phone storage and sending tests run on Node's SQLite. `pnpm smoke` uses Edge's fake microphone to record one interview across two questions and a follow-up, then checks the player and its questions in the dashboard. Smoke previews AI data but never starts a paid analysis.

### Transcripts and themes across interviews (Phase 7)
- **One transcript per interview** (the user's choice), shown **beside the interview** on the participant's page (stacked on narrow screens).
  - Upload a `.txt`, or a subtitle file (`.srt`, `.vtt`) as many free transcription tools make: cue numbers, timings and headers are dropped; WebVTT speakers become "Name: ...". Or paste or type it. A Word document: copy its text in.
  - Research leads and the interviewer can edit it; download it as `DW-001_2026-11-26_interview-1_transcript.txt`.
  - **Nobody's corrections are silently overwritten:** a save names the version it started from, and is refused (409, "Taiwo saved this transcript at ... after you opened it") if someone saved since. One database statement compares and saves, so two saves at the same moment can't both win.
  - Unlike interviews, a transcript is a working document, so it can change. Empty text removes it; the database refuses an empty or over-long (500,000 characters) one.
- **Themes, three ways** (all research-lead only, each one paid request, each starting from a preview of exactly what would be sent; the page **AI themes** in the project menu):
  1. **A survey question** (as since Phase 3c, from the survey's AI themes tab).
  2. **An interview question across all its interviews:** for each interview where it was asked, the interviewer's notes on it and its follow-ups, and the whole transcript (the model is told to use only the parts about that question).
  3. **Everything in the project:** one item per participant (their survey answers, the interviewers' notes, the transcripts), plus each survey response without a participant.
  - Each theme lists the **participants** it came from (DW-001, DW-002... linking to their pages), as well as survey responses. Quotes are kept only if they appear word for word in what was sent, as before.
  - **Privacy:** the user accepted sending transcripts to OpenAI. The existing filter still removes what it can recognise (the team's names, phone numbers, emails, links, ID numbers, and names given in personal survey questions); names that appear only in speech are not recognised. Personal survey questions are left out entirely.
  - **Size:** one request holds up to 400,000 characters (about 100,000 tokens; `THEME_LIMITS` in `packages/db`) and 300 items. If everything doesn't fit, each item gets a fair share (short ones stay whole; the rest share what is left, cut at a word and marked "[...]"). How many were shortened is shown in the preview and the result. Analysing one interview question at a time avoids most shortening.
  - The model gets different instructions for each kind (`apps/worker/src/ai/theme-model.ts`), including keeping quotes in the language spoken (e.g. Pidgin or Yoruba).
- **The data model:** `Analysis` gained `projectId`, `scope` (SURVEY_QUESTION, INTERVIEW_QUESTION, PROJECT) and `target` (`<formId>:<questionId>` or `project`). One analysis in progress per target (a unique index). Database rules: the scope, form, question and target always agree, and an analysis's form is always one of its project's (a trigger). The migration gives existing analyses their form's project (tested on old data).
- **Tests:** shared (file reading, fair shares), worker (what is gathered and sent for both new kinds, names removed, unasked questions skipped, shortening, themes linked to participants, database rules; fake AI model), API (`themes.e2e.test.ts`, `participants.e2e.test.ts`: previews send nothing, requests, refusals, research leads only, other projects 404), the isolation test's route list, and **48 mutation checks, all caught**. `pnpm smoke` (49 steps) edits a transcript in a real browser, and checks the theme previews over HTTP and in the dashboard. It never starts an analysis: that would be a real, paid request.

### Production deployment (Phase 8)
- **Images:** one `Dockerfile` with four targets sharing one build stage (the workspace compiles once). Base image pinned (`node:22.23.5-bookworm-slim`, chosen two weeks after release rather than the version out the day before). The api and worker images get their own production-only dependency trees (`pnpm install --prod --ignore-scripts`: argon2 ships a ready Linux binary, nothing is compiled); the dashboard uses Next.js's standalone output. All run as the `node` user. Sizes: web about 0.4 GB, api and worker about 0.85 GB. The `migrate` image is the full build stage (about 2 GB, it needs Prisma's command-line tool); it runs for seconds and is never a service.
- **Every dashboard page renders on request** (`dynamic = 'force-dynamic'` in the root layout): pages show the signed-in person's data anyway, and the settings only exist on the server, not during the image build (the first build failed trying to prerender the home page).
- **One stack, `fieldnotes-prod`:** never the development stack's project name (`fieldnotes`), which would let the production file take over a development database on the same machine. Postgres 16 and Redis 7 (with a password, even inside Docker) sit on an `internal` network: no published ports, no internet. The API and dashboard are published on `127.0.0.1` only (3101, 3102), so they stay unreachable from outside even though Docker's published ports bypass the server's firewall rules. The worker may reach the internet (the AI service). Each app gets only the settings it needs (the dashboard never sees the database password or the AI key), and the API and worker use a database account without administrator rights (see the review below).
- **Hardened containers:** read-only file systems, `/tmp` in memory, no Linux capabilities, `no-new-privileges`; memory limits sized for a 7.75 GB server shared with aaPanel (about 3.5 GB in all); log rotation (5 × 10 MB per container); `restart: unless-stopped`. Health checks: the API's `/health`, the dashboard's login page, and a heartbeat file the worker touches every 15 s.
- **Production settings refuse to start when wrong:** `APP_ENV=production` (set by the compose file, not `NODE_ENV`, which `next start` sets locally too) makes the API, worker and dashboard refuse placeholders (`CHANGE_ME`, `you@example.com`, ...), missing or short database and Redis passwords, a missing `PLATFORM_OWNER_EMAIL` or `TRUST_PROXY`, non-https `CORS_ORIGINS` and `PUBLIC_API_URL`, and insecure cookies. Each problem is named; values are never printed. (`packages/shared/src/production-config.ts`, tested in each app.)
- **`CORS_ORIGINS` stays empty** (not the dashboard's address, as first planned): browsers never call the API (the dashboard's server does, and phones don't use CORS), so allowing an origin would open access nothing uses.
- **Behind Nginx:** Nginx *replaces* `X-Forwarded-For` with the address it sees (instead of appending to what the client sent), and the API trusts only `loopback,uniquelocal` (Nginx on the host and Docker's private network), so a client can't choose its own address to dodge rate limits. `Host` and `X-Forwarded-Host` are set by Nginx: the dashboard's same-site check compares them with the browser's `Origin`. `location ^~ /` takes priority over aaPanel's default static-file rules (which would otherwise answer requests for the dashboard's scripts from an empty folder).
- **Body sizes:** JSON is at most 1 MB at the API (Nginx allows 2 MB for headers and encoding). Audio uploads (`/sync/recordings/`, up to 200 MB) get their own Nginx location: 210 MB, streamed straight through (`proxy_request_buffering off`), 10-minute timeouts for slow mobile data. **Transcripts are now limited to 900 KB of text** besides 500,000 characters: a save travels as JSON, and 500,000 accented characters would have exceeded 1 MB with an unclear error. The dashboard's own limit for form submissions is 2 MB.
- **Migrations:** `scripts/migrate.sh` runs only `prisma migrate deploy` in the one-off `migrate` container (Prisma called directly: pnpm would try to download itself, and that network has no internet). `deploy.sh` runs it after a backup and **before** the new apps start; if it fails, the running apps are untouched.
- **Deploys and rollback:** `deploy.sh` only fast-forwards to `origin/main` (refuses local changes on the server), tags the running images `:previous`, builds, backs up, migrates, starts, and waits up to 3 minutes for all health checks. If they fail, it re-tags `:previous` as `:current` and starts those again. A rollback restores the code, not the database: migrations are written to only add things, so the previous code keeps working with them.
- **Backups:** nightly via aaPanel's cron, one folder per run in `/www/backup/fieldnotes` (root-only: `umask 077`, folder mode 700): `pg_dump` in custom format (compressed), the storage volume as `tar.gz`, row counts, and `SHA256SUMS`. Each file is read back right away (`pg_restore --list`, `gzip -t`); a half-written backup never looks complete (written to `.partial`, renamed at the end); runs can't overlap (`flock`); 14 days kept. Redis isn't backed up: it holds only the job queue and dashboard sign-ins. Keep copies off the server too.
- **Restore tests:** `restore.sh --test` restores into a scratch database and a scratch volume, checks the checksums, compares row counts with those recorded at backup time, and checks that every uploaded recording has its audio file, then deletes the scratch copies. CI runs a backup and a restore test on every push.
- **CI builds and runs the production stack** (`production` job): ShellCheck for the scripts, the compose file with the example settings, all four images, the stack with random throwaway secrets, migrations, health checks, no published Postgres/Redis or `0.0.0.0` ports, backup and restore test, and the API refusing the unfilled example settings. A broken Dockerfile, compose file or script fails the build, not the server.
- **The Android release** (`apk-production`, `production`): `FIELDNOTES_BUILD=production` makes `app.config.ts` turn plain-HTTP traffic off and refuse a non-https server address; the API's address is built in. Development builds are unchanged.
- **Known limits:** one server, one copy of everything (backups on the same disk until you copy them off); the images are rebuilt on the server at each deploy (a few minutes, no registry needed).
- **Independent security review** (a separate reviewer, read only), all fixed:
  - *High:* `restore.sh --to-production` could delete the very backup it was restoring (its safety backup pruned folders older than 14 days) after dropping the database. The restore now holds the backup lock throughout, its safety backup never prunes, and it opens the backup's files before touching the database.
  - *Medium:* a deploy that failed before starting the new apps left the `:current` images pointing at the unchecked build. New images are now built as `:candidate` and become `:current` only after the migrations work.
  - *Medium:* every dashboard sign-in, sign-up and session refresh reached the API from the dashboard's own address, so ten wrong passwords could lock the owner out of the dashboard for everyone (the Phase 2f known limit). The dashboard now passes on the visitor's address (from Nginx's `X-Forwarded-For`, only if it is an IP); the API trusts it only from Docker's private network.
  - *Low:* the apps used the Postgres superuser. They now use their own account, `fieldnotes_app` (`APP_DB_PASSWORD`): it reads and writes data but can't change tables or run commands on the database server. `migrate.sh` creates it and grants it every table after each migration (the SQL goes in on stdin, so the password never appears on a command line). Migrations and backups keep the administrator account.
  - *Low:* the Redis password appeared on a command line every 10 s (the health check); it now comes from `REDISCLI_AUTH`, and Redis runs as its own user again (it had been running as root inside its container).
  - *Low:* the dashboard now checks its settings when it starts (`instrumentation.ts`), so a wrong production setting fails the health check and the deploy rolls back. `.dockerignore` excludes `.env` files and credentials in every folder.
  - *To check:* Let's Encrypt renewals. Both Nginx snippets now answer `/.well-known/acme-challenge/` from the site's folder, so renewals work whatever rule aaPanel wrote.

### Accounts and password recovery (Phase 9)
- **A research lead gets a participant prefix when they start a project**, made from the project's name (initials, up to three letters, e.g. "Water access study" gives WAS; "RL" when the name has no letters or digits; a number is added if it is taken in the project). It can be changed on the Team page. A one-off migration gave every existing lead without a prefix one the same way. The Participants and Submissions pages tell a lead that data is collected in the FieldNotes app, link to Team, and warn when the lead has no prefix. The app's "no prefix" message now says who can fix it (a research lead of that project, on the Team page) and what to do afterwards ("Update forms").
- **Account page** (dashboard: your name in the top bar; app: "Your account"): change your name; change your password (the current one is required, the same rules as sign-up, stored with argon2); "Sign out of all other devices". Changing the password also ends your other sign-ins but keeps this one. **No list of devices**: a session records neither a device nor when it was last used, so there is nothing honest to show (skipped, as the brief allowed). Your projects and your role in each; a field worker can leave a project, and a research lead can too unless they are its last one. The app won't leave a project while work for it is waiting to be sent.
- **Reset links without email** (always available). A research lead presses "Reset link" next to a field worker on the Team page. (Phase 9 also let the platform owner make links for anyone; Phase 9g removed that.) The link is shown once, to copy and send (WhatsApp, SMS...). It contains 32 random bytes; the database keeps only their SHA-256 hash, so a copy of the database can't be used to reset anyone. The token sits after `#` in the link (`/reset-password#token=...`), which browsers never send to a server, so it never appears in Nginx's or the dashboard's logs; the page removes it from the address bar at once. A link works once, for 24 hours; a newer link replaces an older one; deactivating the account cancels it. Using it ends every sign-in of that account (phones too).
- **The cross-project rule:** accounts are shared between projects, so a lead may make a link only if they are a research lead of *every* project the person is in. Otherwise: "This person is also in another project; they must use email recovery ("Forgot password?"), or ask the platform owner to send them a reset email." A lead can never make one for a research lead (of any project), for the platform owner, or for themselves (that's the Account page). The check runs inside a transaction holding the same lock as other member changes, after re-checking that the acting person is still a lead, so a promotion or join at the same moment can't slip past it.
- **(Replaced in Phase 9g.)** ~~The platform owner can reset anyone (link or new password).~~ This deliberately replaced the Phase 5 rule that kept the owner from resetting people in projects they weren't in: without email, someone must be able to help a research lead. In return nothing can be hidden: **every reset is recorded** (who, whom, when, how, through which project) in `PasswordResetAudit`, a table the database itself refuses to change or delete (a trigger rejects UPDATE, DELETE and TRUNCATE; accounts in it can't be deleted). The person sees their own record on their Account page; the platform owner sees everyone's on each account's page (since Phase 9g without project names).
- **Forgot password by email** (optional; off until configured). On only when all five `SMTP_` settings are set (half a setup is refused at startup, in development too) and `PUBLIC_WEB_URL` is the dashboard's address. `POST /auth/forgot-password` always gives the same answer, at the same speed, whether or not the account exists: the lookup and sending happen after the answer, in the background. Limits: 10 requests per address per 15 minutes (then an open "Too many requests"), and 3 emails per account per 15 minutes (silently: the same answer, nothing more sent). Only a user id waits in the job queue (Redis); **the worker makes the token** when it sends, so neither the token nor the email address is ever stored in Redis. Links from email work for 1 hour. The email never contains a password. The connection to the mail server is always encrypted (TLS on 465, STARTTLS required on 587 in production). While email is off, the screens say "Ask your research lead to reset your password", the platform owner sees "Password recovery by email is off" on the dashboard, and `deploy.sh` and `pnpm smoke` report it. When it is on, the platform owner has a **Send test email** button (Accounts page), to their own address.
- **Rate limits** for links: 20 links per person making them and 5 per person reset per window; using and checking links: 20 and 60 per address. They are kept in the API's memory (one API process; the Phase 2f known limit).
- **The platform owner's own password:** nobody may reset it from the dashboard except the owner, so `scripts/reset-owner-password.sh` does it on the server, inside the api container. Since Phase 9g it works only for the account named by `PLATFORM_OWNER_EMAIL` and refuses any other email (even another platform owner's, and everything when the setting is missing). It asks for that email (as a check) and the new password twice, hidden, never on a command line (so not in the shell history); it ends every sign-in and is recorded as "Reset on the server". `pnpm platform-owner` stays the development-only version.
- **Smoke test** additions: the lead's automatic prefix and changing it, a reset link for a field worker (works once, ends sign-ins, recorded), and a password change (current password required, other sign-ins end).
- **Independent security review** of all Phase 9 sign-in and recovery changes (a separate reviewer, read only); every finding is fixed:
  - *High:* a research lead's reset link was checked only when it was made. If the field worker joined another project, or started their own, within the 24 hours, the lead could still use the link and so reach that other project. The whole rule is now checked again when the link is used (and the lead must still be an active research lead of the project); otherwise: "This link no longer works...".
  - *Medium:* the check could race a join, a new project or a promotion happening at the same moment. It now locks the person's account row first; joining or starting a project (a new membership refers to that row) and promotion (which now takes a share lock on it) wait until the check is done.
  - *Low:* anyone who knew an address could cancel a link a research lead had just handed over, by asking for "Forgot password?" emails. A new emailed link now replaces only an older emailed link.
  - *Low:* changing your own password, or being deactivated, now cancels links still waiting for your account (before, a lead's link kept working for 24 hours).
  - *Low:* a lead was told whether a field worker leads a project elsewhere. Now the answer is "also in another project" unless it's a project this lead leads too.
  - *Low:* the API container received the mail password, which only the worker uses. The API now gets a stand-in that only says "set".
  - *Policy, as the brief asked:* the platform owner can reset anyone's password, so in effect reach any project's data. This replaces Phase 5's "manages accounts, never project data"; every such reset is recorded and shown to the person. **Undone in Phase 9g** (the user's decision), next section.

### What the platform owner can and cannot do (Phase 9g)

The user decided the platform owner must have **no way to obtain, see, set or use anyone else's password or reset link**, so that running the server never means being able to read a study.

- **Removed:** the platform owner's reset link (`POST /users/:id/reset-link`), "set a new password" (`POST /users/:id/reset-password`), and "new account with a first password" (`POST /users` and the Accounts page's **New account**). That last one was not in the brief, but choosing someone's first password is also setting it. People make their own accounts (the dashboard's sign-up page, or the app), so only they ever know their password. All three routes now answer 404, and tests check that nothing changes.
- **Links made before the upgrade stop working.** A platform owner's link still waiting in the database is refused when checked or used (the code treats `OWNER_LINK` as retired); no data is deleted.
- **Instead: "Send reset email"** (Accounts page, only while email is set up). It sends the normal "Forgot password?" email to the account's **own** address. The worker makes the link and emails it; the platform owner gets back only "Sent", and the link is never returned, stored readably or logged. It is recorded ("reset link emailed to you at the platform owner's request", who, when) before anything is sent; the email itself says the platform owner asked, and the person sees the record on their Account page in the dashboard (the app has no reset record yet). A password changed with it is recorded the same way. Limits: 3 per account and 20 per platform owner per 15 minutes. Not for yourself (use "Forgot password?" or your Account page) and not for a deactivated account. Only the person can change their account's email address (Phase 10), so the email can't be redirected.
- **Research leads keep their reset link** for field workers, with the same rules: they must lead every project the person is in, never a research lead, checked again when the link is used.
- **The owner recovery script** works only for the `PLATFORM_OWNER_EMAIL` account (see above).
- **No project data for the platform owner:** every project route answers 404 to a platform owner who isn't a member (tested route by route), and their own pages (accounts, reset records, project list, sync) show nothing of other projects, not even a project's name. A test signs in as the platform owner and checks every one of those answers for project B's names, data and ids.
- **The cost (written down so it isn't a surprise):** without email, research leads, and people in projects with different leads, can't recover a forgotten password at all. Setting up email (`SMTP_` settings) fixes that.
- **Choose the mail service with care.** If `SMTP_` is an ordinary mailbox (a Gmail or hosting mailbox), every email it sends, reset links included, is kept in that mailbox's "Sent" folder, and whoever can read that mailbox could use a link within its hour (the link that undoes an email change even for 3 days, without a password). Use a transactional email service that doesn't keep message bodies, or a mailbox only you can open. (Like the server itself, this belongs to "whoever administers the server".)
- **Independent security review of Phase 9g** (a separate reviewer, read only). No High findings; fixed:
  - *Medium:* the platform owner could rename someone to a message ("IT notice: forward this email to...") and have the genuine reset email put it right above the link. Reset emails now carry no name at all (only the address, the link and fixed words), say when the platform owner asked, and say never to forward the link.
  - *Low:* people who use only the app were not told the platform owner asked. The email now says so.
  - *Low:* the platform owner's view of a reset record named the research lead who made a link, which tells who works with whom in a project they are not in. It now says only "a research lead".
  - *Low:* the server script's comment still said the platform owner could reset anyone.
  - *Defence in depth:* a research lead's link with no maker or project on record (which the API can't make today) is now refused rather than accepted unchecked.
  - *Accepted:* renaming an account is not recorded (it no longer reaches any email); rate limits are kept in the API's memory; a reset record entry is written even if the email then fails to send.

**What the platform owner can and cannot see** (plain language, for a privacy notice):

> The platform owner is the person who runs this FieldNotes server. They can see the list of accounts (each person's name, email address, whether the account is active, and when it was made), and the record of password resets for each account (when and how, but not which project, nor which research lead). They can rename an account, switch an account off and on again, and, if email is set up, have a password reset email sent to the account's own address; that email says the platform owner asked, and the person can also see it on their Account page. They cannot see, choose or reset anyone's password, and never receive a reset link. They cannot see any project they are not a member of: not its name, forms, participants, survey answers, interviews, transcripts, recordings, exports or AI themes. They can only join a project with a code from that project's research lead, like anyone else. (This describes what the FieldNotes software allows. Whoever administers the server machine itself has technical access to the stored files and database, as with any hosted service; that access is protected separately, by the server's own logins and backups.)

### Preferences, email change and the AI switches (Phase 10)

**Preferences**
- **Stored per account** (`UserPreferences`), so the dashboard and the app show the same ones: language, time zone, date format, colours (light, dark or the device's), text size (100%, 115%, 130%). An account without a row uses the defaults. They change only how things are *shown*: the data, the CSV exports and the file names stay in UTC.
- **The default time zone is the device's.** The dashboard's pages are made on the server, which can't know it, so a tiny script stores the browser's time zone in a cookie, `fieldnotes_tz` (only a name such as `Africa/Johannesburg`, read by this server alone and checked against the list). Before the first visit sets it, times are shown in UTC. This is the only cookie besides the sign-in one.
- **The app keeps a copy on the phone**, so it looks right offline; changing a preference needs a connection, because the account's copy is the shared one.
- **All interface text is in translation files** (`en.json` in each app). Tests fail if a screen has text written into the code, if a file has a text nobody uses, or if a language file doesn't match the language list. See "Adding a language".

**Changing your email address**
- The address is how you sign in and where reset links go: whoever controls it controls the account. So: (1) asking needs the **current password**; (2) the link goes to the **new** address, and a notice to the **old** one, without a link, which always goes first; (3) **nothing changes until the link is opened and the password typed again**; (4) then every other sign-in ends and unused reset links stop working.
- **Asking for the password on the link's page is stricter than the brief.** Otherwise a typing mistake in the new address would send a stranger a link that makes *their* address the account's, and "Forgot password?" would do the rest.
- Limits: 5 requests per account per day, 5 links per address per day, one hour per link, one link at a time (a new request cancels the last one). As with reset links, only a hash of the link's token is stored, and the worker makes the token, so it never passes through the API or the queue.
- **Not within 7 days of using a research lead's reset link**, because the lead could have used it themselves (see the review below).
- **Only while email is on**, and only for yourself: there is no route to change anyone else's address, for the platform owner either.
- **If the platform owner changes their own address**, `PLATFORM_OWNER_EMAIL` in the server's `.env.production` must be changed too (the page says so); otherwise `scripts/reset-owner-password.sh` looks for the old address.

**Undoing an email change** (added after the Phase 10 review)
- **Why:** someone who knows your password could move your account to *their* address, and then nobody could give it back. Now the "your address was changed" email to the **previous** address carries a link that undoes the change, for **3 days**, once. The email says first that you can ignore it if the change was yours, and then plainly: "If this wasn't you, use the link below within 3 days."
- **What undoing does:** the previous address is back, **every** sign-in ends, waiting reset links stop working (also links the account itself had made for others, as a research lead), and the password is replaced by one nobody knows. A normal reset link is then emailed to the previous address, and only a link sent by email can set the new password: a research lead's link is refused until then (the platform owner's recovery script on the server still works for their own account). The address that had been new gets an email saying it was undone.
- **The link needs no password,** because whoever took the account may have changed it. Opening the link only shows a page; nothing happens until the button is pressed, since some mail programs open links by themselves.
- **"Lock this change now"** switches the link off at once, but works only **from 24 hours after the email with that link was sent**. Until then the page that confirms the new address and the dashboard's Account page say "You can lock this change from <time>" instead of showing the button, and the API refuses (409). (The confirmation page is shown just before the email goes out, so its time is the earliest possible; the Account page has the exact one, or says that the email has not been sent yet.) So a thief can't switch the link off straight away: the owner always has a day after the email, or until the 3 days are over. After it, the button is there for as long as the link works (3 days after the change, unless locked). Use it if the change was yours and other people can read the old mailbox. The previous address gets an email saying that the link is off.
- **Three things that keep the undo possible:** nobody else can take the previous address meanwhile (signing up with it gets the usual "already exists"); a second change has to wait until the first is locked (so at least 24 hours) or 3 days old; and the address only changes if the email about it could be queued. That email is retried for about 4 hours, and after that every hour until the 3 days are over.
- **It says nothing to strangers:** a link that is unknown, used, locked or too old always gets the same answer. Only a hash of the link is stored, the worker makes it, and attempts are limited per address (20 uses and 60 checks per 15 minutes).
- **The history** on the Account page shows when your address was changed, locked or changed back. It is append-only, like the reset record, and contains no addresses.
- **What it does not solve:** the lock button works for whoever is signed in at the new address, so after 24 hours a thief can press it too, and then only deactivating the account helps. The first day is what counts, and the email says so. The other side of it: your own change stays undoable for that first day, also by someone else who can read your old mailbox.
- **If the email is late:** "sent" means that your mail service accepted it. While it can't be sent (the mail service is down, or its daily limit is used up, which a thief could try to cause with many "Forgot password?" requests), the change can't be locked either, so a thief can't lock it early this way. But the 3 days still count from the change: a late email leaves less time to undo (and says how much), and if none can be sent for the whole 3 days, there is no undo. So watch the worker's log for failed email jobs, and choose a mail service with a generous daily limit. The other side of it: your own change can't be locked either until a day after the email went out. FieldNotes can't see whether an accepted email really arrived. The first notice ("someone asked to change it"), sent *before* anything changes, remains the best moment to act, and says so.
- **For the platform owner, when someone says their account was taken:** press **Deactivate**. That stops the thief, who can't lock the change any more, while the undo link keeps working. Reactivate only **after** the person has used the link: until then the account still has the thief's address. Then they use "Forgot password?".
- **Independent security review of this change** (a separate reviewer, read only). No High findings. *Medium, fixed:* the lock button of a page left open still worked after the account was deactivated; reset links that a thief made in a research lead's account, for that lead's field workers, survived the undo. *Low, fixed:* the email with the undo link could fail for good unnoticed; a repeated job could switch off a link already delivered; the previous address wasn't told about a lock; a few misleading texts, and an error page where a message was meant. *Accepted:* the lock button in a thief's hands (above; since then it has a 24-hour wait); undoing doesn't bring back members, roles or join codes a thief changed in a project (the page tells research leads to check); links a research lead made for others also survive an ordinary password reset of that lead, for up to 24 hours, as before.
- **Security review of the 24-hour wait** (2026-12-16, a separate reviewer, read only). No High findings; locking early is refused on both pages, also in a race. *Low, fixed:* a late email said "within 3 days" although less was left; a device with a wrong clock got misleading advice. *Medium, fixed:* the 24 hours ran from the change, also while the email could not be sent; they now start when it is sent (user's decision). A second look at that fix found, *Medium, fixed:* when two runs of the email job overlapped, the 24 hours could start although the link that arrived had already been replaced.
- **Found while testing this, and fixed:** on a first visit, the secret of an emailed link (password reset, new address, undo) came back into the address bar and the browser's history after the page had removed it, because Next.js refreshed the page with the address it remembered. It was never sent to a server. All three pages now use `takeLinkToken` (apps/web/src/lib/link-token.ts), and the browser test looks again after that refresh.

**The AI switches**
- **Two people decide.** The *platform owner* turns AI themes on for the server (Accounts > AI themes), which needs a key in the environment; otherwise the page says which setting is missing. Then a *research lead* turns them on for their own project (Settings), by ticking: "Participant answers, notes and transcripts, with recognised personal details removed, will be sent to <service>. My consent forms and ethics approval allow this." Both start **off**, also for existing projects.
- **The record** (`ProjectAiRecord`): who, when, which service, and the sentence they confirmed, word for word. It is append-only (a database trigger refuses changes and deletions), and every member of the project sees it (field workers on their "AI use" page). It is on the dashboard, not in the app.
- **The confirmation names one AI service.** If the server later changes `AI_PROVIDER`, the project's switch no longer counts until a research lead confirms the new one.
- **Enforced twice on the server.** The API checks both switches in the same transaction that creates the analysis, holding the project's row, so a switch can't be turned off in between. The worker checks them again before it starts, and once more right before sending: an analysis still waiting when a switch goes off fails with a clear message and sends nothing. (A request already on its way to the AI service can't be recalled.)
- **What stays possible when it's off:** reading earlier results, and the previews, which send nothing.
- **Daily limit:** 5 analyses per project in any 24 hours, changed by the platform owner (1 to 100, one number for every project). It counts analyses that were started, also failed ones, under the same lock, so two people clicking at once can't pass it.
- **The key is never shown:** the API answers only "set" or "not set", and in production the API container doesn't even have the key, only a stand-in (the worker has it).
- **The platform owner still sees no project data:** they don't see which projects turned AI on.

**The Accounts page:** the email status, the test email and the warning that email is off moved into one collapsed **Email** section; the warning was on every page before.

**Independent security review of Phase 10** (a separate reviewer, read only). No High findings. Fixed:
- *Medium:* a "Forgot password?" email being made at the very moment an address changed could send a working link to the *old* address. The worker now reads the address under the same lock that the change takes.
- *Medium (in part):* a research lead could use their own reset link for a field worker and then move the account to an address they control, for good. The address can't change for 7 days after a lead's link was used, so its owner can still take the account back with "Forgot password?".
- *Low:* deactivating an account now cancels a waiting email change; the link is sent only after the mail server has taken the notice to the old address; a link can't be used once email is turned off; expired and 30-day-old change records are deleted; mail errors in the log no longer repeat an address; using a reset link and an email change at the same moment wait for each other; the AI record is always shown in full and keeps the person's name as it was; an answer the AI service already charged for is not asked for again automatically; unknown AI errors are stored without their text, which could have repeated a badly written key.
- **Accepted at first, since fixed in part:** whoever knew someone's password could move the account to their own address, and nobody could hand it back. See "Undoing an email change" above for the fix and for what it does not solve.
- *Also accepted:* a temporary AI failure (a timeout) is tried up to 3 times and may be charged each time, though it counts once towards the limit; rate limits are kept in the API's memory.

**Private by default:** no analytics, no tracking, no outside fonts or scripts. The only outside services are the ones you set up: the mail service and the AI service.
