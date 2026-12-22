# FieldNotes

Offline-first survey and fieldwork collection platform.

## Stack

Monorepo (pnpm workspaces): apps/api (NestJS), apps/worker (BullMQ),
apps/web (Next.js admin), apps/mobile (Expo), packages/shared (Zod).
Postgres + Prisma, Redis, Docker Compose.

## Rules

- Build in small phases. Stop after each phase and explain what you built.
- Explain every new concept in plain language. I am a learner.
- Never commit secrets. Use .env and .env.example.
- Submissions are append-only. Client-generated UUIDs make sync idempotent.
- Form versions are immutable once published.
- Roles are per project: OWNER ("Research lead") and COLLECTOR ("Field worker").
  Accounts have no global role; one platform owner manages accounts.
- The platform owner can never obtain, see, set or use anyone else's password
  or reset link, and sees no data of projects they are not in (Phase 9g).
- Projects are isolated: every project route checks membership AND filters
  every query by projectId (see Phase 5).

## Current phase

Phase 1 complete (monorepo, Docker, Prisma schema, auth, guards, tests).
Phase 2 complete: form definitions and answer validation (shared), forms API
with versioning, sync API, submissions API with CSV export, rotating refresh
tokens and sessions, rate limiting, user management, env validation, CORS,
GitHub Actions CI, and `pnpm smoke` (end-to-end check). Decisions are recorded
in README.md under "Decisions".
Phase 3 complete: apps/worker (BullMQ jobs: exports and AI theme analysis
of submissions) and apps/web (the admin web dashboard).
- 3a done: worker skeleton (plain TypeScript + BullMQ, job contracts in
  packages/shared/src/jobs.ts, Zod-checked job data, retries, graceful
  shutdown, `ping` job, `pnpm worker:dev` / `pnpm worker:ping`).
- 3b done: exports as background jobs. The database (schema, migrations,
  client) moved to packages/db, shared by api and worker. Export table,
  POST /forms/:id/exports, GET /exports[/:id[/download]], snapshot reads,
  hourly expiry job, files in EXPORTS_DIR.
- 3c done: AI theme analysis in the worker. Provider is a setting:
  AI_PROVIDER=openai (default, the user has OpenAI API credit; model
  gpt-6-luna) or anthropic (claude-opus-5-5); one file per provider in
  apps/worker/src/ai. The user chose "remove personal details first":
  redaction in packages/shared/src/redaction.ts, `personal` flag on
  questions, preview endpoint, only redacted answers are ever sent. Tests
  never call the real API; `pnpm ai:check` does (paid, made-up answers).
- 3d done: apps/web (Next.js 16, port 3001): sign-in with server-side
  sessions (tokens in Redis, only a random id in an httpOnly cookie,
  refresh under a Redis lock), admin-only, every page calls requireAdmin().
  The browser never calls the API (CORS_ORIGINS stays empty). Redirects must
  stay relative (see lib/redirect.ts).
- 3e done: form builder (forms list, new form, draft editor as a client
  component validated with the shared Zod rules, locked ids/types after
  publishing, server actions that re-check the session and arguments).
  Playwright browser test (apps/web/e2e, Edge) runs in `pnpm smoke`, not CI.
- 3f done: form tabs (Questions, Submissions, Exports, AI themes),
  submissions list/detail (shared formatAnswer), exports with auto-refresh
  and downloads streamed through the web server (/exports/:id/download),
  AI preview page (sends nothing) and analysis results. Browser tests never
  start a (paid) analysis.
- 3g done: user management (list, new user with a generated password,
  rename, change role, reset password, deactivate/reactivate; your own page
  offers nothing the API would refuse). Browser test checks each step from
  a second browser (what the login page says to that user).
Phase 4: apps/mobile (Expo SDK 58), the enumerators' offline app using
GET /sync/forms and POST /sync/submissions.
- 4a done: sign-in with an offline-first session (secure store; offline
  never signs out; single-flight refresh), server address on the sign-in
  screen, web build tested in Edge by `pnpm smoke`.
- 4b done: forms stored on the phone in SQLite (expo-sqlite; storage code
  uses a small SqlDb interface, tested with node:sqlite), synced with the
  server's serverTime as the position, versions stored once by id, cleared
  when the server changes, schema versioned with PRAGMA user_version.
- 4c-4e done together (the user asked for one complete build, tested once):
  sign-up in the app with a join code (user's choice: admin shares a code
  from the dashboard's Users page; POST /auth/join, ENUMERATOR only, rate
  limited; JoinCode table, one row), interviews on the phone (drafts saved
  as you type, finish checked with shared validateAnswers, client UUIDs),
  automatic sending queue (batches by count and UTF-8 size, per-item
  results, split on 413, offline-safe), several accounts per phone, forms
  kept per server, 30-day cleanup of sent ones, installable Android APK via
  EAS Build (`pnpm mobile:apk`, cleartext HTTP allowed for LAN, backup off).
Phase 4 complete (the join-code sign-up of 4c was replaced in Phase 5).
Phase 5 complete: many independent research projects on one server.
- Roles are per project: ProjectMember OWNER ("Research lead") / COLLECTOR
  ("Field worker"). Accounts have no global role; isPlatformOwner (first
  account, or PLATFORM_OWNER_EMAIL) manages accounts only, never project
  data. Anyone can register; LEAD_SIGNUP=open|closed (default closed)
  decides who starts projects. Join codes are per project.
- Every project route is /projects/:projectId/... with TWO locks: AccessGuard
  (@ProjectRoles, membership read fresh, 404 for non-members) and every
  service query filtered by projectId. Keep both for any new route, and add
  it to apps/api/test/isolation.e2e.test.ts and scripts/mutation-check.mjs.
- Field workers see only their own submissions; sync sends all the user's
  projects (a project joined since the last sync in full) and refuses
  uploads to other projects' versions.
- Migration 20261124180000_projects moved old data into "Default project".
- Dashboard: /projects/[projectId]/..., project switcher, Team (join code,
  members), Settings, Accounts (platform owner), /signup. App: create
  account, then "Join a project"; forms listed by project.
- An independent review's findings were fixed (see README "Research
  projects (Phase 5)").
Removed in Phase 5: the global Role enum, JoinCode table, POST /auth/join.
Rules above that say ADMIN/ENUMERATOR now mean OWNER/COLLECTOR per project.
Phase 6 complete: participants, consent, surveys and recorded interviews
(README "Participants, consent and recorded interviews (Phase 6)").
- Participants: code PREFIX-NNN, prefix per field worker per project (set by
  the research lead on Team), consent date required, recordingConsent
  separate; append-only. No names stored.
- Form.kind SURVEY | INTERVIEW_GUIDE (fixed; guides open questions only).
  Submissions may name a participantId (same project; collectors: own only).
- Interviews: entries (guide questions + follow-ups via parentKey, notes),
  recordings with sha256/byteSize; details via POST /sync/interviews, audio
  via PUT /sync/recordings/:id into RECORDINGS_DIR (back it up with the DB).
  Dashboard plays audio through the web server (Range passed on, no-store).
- App: Participants screen per project, consent screen, participant page,
  recorder (expo-audio, keep-awake); sends participants -> surveys ->
  interviews -> audio. Without a prefix, anonymous surveys work as before.
- Migration 20261124210000_participants_interviews (adds only).
- Transcription deferred (user's decision).
- After Phase 6: pnpm seed:demo (demo project, DW prefix; see Phase 10); recordings download
  named DW-001_<date>_interview-N_Q2-followup-1_take-1.m4a (shared rules,
  API zip per interview); app takes have UUID v7 ids (take order); app
  playback pause/skip.
Phase 7 complete: transcripts and themes across interviews
(README "Transcripts and themes across interviews (Phase 7)").
- Transcript: one per interview (user's choice), editable by research leads
  and the interviewer, beside the interview on the dashboard; uploads
  .txt/.srt/.vtt; saves carry baseUpdatedAt (409 if someone saved since).
- Analysis.scope: SURVEY_QUESTION | INTERVIEW_QUESTION | PROJECT, with
  projectId and target ("<formId>:<questionId>" or "project"). Material is
  gathered in packages/db/src/theme-input.ts (shared by API preview and
  worker); fair-share shortening to 400k characters. Themes carry
  participantIds. User accepted sending transcripts to OpenAI.
- Dashboard: project page "AI themes" (previews first; smoke never starts a
  paid analysis). Mutation checks: 48/48.
- Requested interview-recording follow-up: new phone interviews use one
  continuous audio file with `startMs` chapter markers; pause/resume and stop
  controls; dashboard chapters seek in one player. Older per-question files
  remain supported. No migration was needed (the file points to the first
  entry). See README "Recorded interview audio" and its tests.
Phase 8 complete: production deployment on the user's VPS (Ubuntu 24, aaPanel
Nginx with Let's Encrypt in front of Docker; fieldnotes.taiyeorija.com and
fieldnotes-api.taiyeorija.com). README "Deploying to a VPS with aaPanel" and
"Production deployment (Phase 8)"; beginner guide scripts/server-first-time.md.
- Dockerfile targets api/worker/web/migrate; docker-compose.prod.yml (project
  fieldnotes-prod, never the dev "fieldnotes"); Postgres/Redis internal only;
  api/web on 127.0.0.1:3101/3102; read-only, no capabilities, non-root.
- APP_ENV=production (set by compose) makes api/worker/web refuse placeholder
  or missing settings (packages/shared/src/production-config.ts). CORS_ORIGINS
  stays empty; TRUST_PROXY=loopback,uniquelocal; Nginx replaces X-Forwarded-For.
- scripts/deploy.sh (backup, migrate, health checks, rollback to :previous),
  migrate.sh (migrate deploy only), backup.sh, restore.sh (--test scratch copy;
  --to-production). deploy/nginx/*.conf for aaPanel. The user runs all of it:
  never connect to the server.
- Android release: EAS profiles production / apk-production
  (FIELDNOTES_BUILD=production: https API built in, cleartext off).
- CI job "production" builds the images and runs the stack, backup and
  restore test on every push.
- Transcripts are limited to 900 KB of text (JSON limit 1 MB).
- After an independent security review: api/worker use the non-superuser
  database account fieldnotes_app (APP_DB_PASSWORD; granted by migrate.sh);
  deploys build :candidate and switch to :current after migrations; the
  dashboard forwards the visitor's IP (lib/client-address.ts) for the API's
  rate limits; restore holds the backup lock and never prunes.
Phase 9 complete: lead onboarding, account settings, password recovery
(README "Accounts and password recovery (Phase 9)").
- A project's creator gets a participant prefix (suggestParticipantPrefix);
  migration 20261215090000 filled existing leads. Participants/Submissions
  pages say data comes from the app; the app's no-prefix text says who fixes it.
- /account (web) and the app's "Your account": rename, change password
  (current one required; ends other sessions), sign out other devices, leave a
  project (last lead can't). No device list (sessions don't record devices).
- Reset links (PasswordResetToken: sha256 of 32 random bytes, single use,
  24 h; token after "#" in /reset-password). Leads: only field workers whose
  EVERY project they lead, never a lead/platform owner/self, checked under the
  account row lock, when made AND when used. PasswordResetAudit is
  append-only (DB trigger); migration 20261215100000.
- Forgot password by email: off unless all five SMTP_ + PUBLIC_WEB_URL are
  set; same answer for unknown emails; the worker makes the token (queue holds
  only a user id); 1 h. Send test email (platform owner). PUBLIC_WEB_URL is
  required in production.
- scripts/reset-owner-password.sh: the platform owner's password on the
  server (docker compose exec api), only the PLATFORM_OWNER_EMAIL account.
- An independent review of all Phase 9 auth was fixed (README, end of
  "Accounts and password recovery (Phase 9)").
- Phase 9g (user's decision; README "What the platform owner can and cannot
  do (Phase 9g)"): removed the platform owner's reset link, set-password and
  "new account with a password" (POST /users; people sign up themselves).
  Instead "Send reset email" (POST /users/:id/send-reset-email, only while
  SMTP is on): the worker emails the normal link to the account's own address
  (job { userId, requestedById }, method OWNER_EMAIL); recorded, shown to the
  person. Old OWNER_LINK tokens are refused. The owner's view of reset records
  has no project names. Migration 20261216090000_owner_reset_email (enum value
  only). Isolation test covers the owner's own routes. Reset emails carry
  no name (the owner can rename accounts) and say who asked; the owner's view
  of a lead's link says only "a research lead". Mutation checks: 91/91.
Phase 10 complete: preferences, email change, AI switches (README "Preferences,
email change and the AI switches (Phase 10)"). Migration 20261216120000.
- UserPreferences per account, shared by web and app (GET/PATCH
  /me/preferences): language, time zone (null = the device's), dates, theme,
  text size. Show dates with t.when / t.day, never toLocaleString or "UTC".
- All interface text is in apps/web/src/i18n/en.json and
  apps/mobile/src/i18n/en.json (core: packages/shared/src/i18n.ts); tests
  refuse text written into JSX and unused messages. English only: never add a
  machine translation. README "Adding a language".
- Email change (/me/email-change, public /auth/confirm-email): only while SMTP
  is on; current password to ask AND on the link's page; link to the new
  address, notice to the old (first); other sessions and reset links end. Not
  within 7 days of a lead's reset link. The worker reads an address to send a
  reset link to only under the account's row lock.
- Undo link (user's decision, 2026-12-16; README "Undoing an email change"):
  the "changed" email to the OLD address undoes the change for 3 days, once, no
  password; reverts the address, ends ALL sessions, replaces the password by a
  random one and sets User.mustResetByEmail (only an emailed reset link, or the
  owner script, clears it; lead links refused). "Lock this change now" (Account
  page, confirmation page) closes it, but only from 24 hours after that email
  was sent (undoEmailSentAt, emailLockFrom; user's decision; 409 before, also
  while it is unsent; the pages show the time). Meanwhile the old address is kept
  (isAddressKept: check it after writing, in any code that takes an address) and
  no second change can be asked for. EmailChangeRecord is append-only, without
  addresses. Migration 20261217090000_undo_email_change. A deactivated account
  can be undone, not locked. Mutation checks: 151 entries.
- AI themes are OFF until the platform owner (PATCH /admin/ai, needs a key)
  AND a research lead (PUT /projects/:id/ai, confirms aiConsentStatement) turn
  them on. ProjectAiRecord is append-only, visible to all members. Checked in
  the API (project row locked) and in the worker (before claiming and right
  before sending). Daily limit per project (PlatformSettings.aiDailyLimit, 5).
  Any new route that starts an analysis must go through AiService.
- pnpm seed:demo makes "DEMO (made-up data): livelihoods study" with made-up
  people (apps/api/src/scripts/demo-data.ts). README "Recording a demo safely".
- pnpm smoke uses a made-up AI key and a dead address; never start an analysis.
Phase 11 complete: one recording per interview, mobile redesign (README
"Recorded interview audio (Phase 11)", "The mobile app's design (Phase 11)",
apps/mobile/DESIGN.md). Migration 20261217120000_recording_start (one column).
- apps/mobile/src/recording: the phone records raw AAC (ADTS, readable after a
  crash) and rewrites it losslessly into one .m4a on Stop or recovery (several
  files only over 90 min). recorder.ts (states, tested without a phone),
  phone-audio.ts (expo-audio; a silent player notices calls on Android),
  checklist.ts (ticks and startMs), save-recording.ts. Never go back to
  recording .m4a directly: a crash would lose the whole interview.
- startMs of an entry and of a recording is always an offset from the start of
  the interview's recording. interviewTimeline (shared) orders files and gives
  old interviews (several takes) times; timeline.ts (shared) has clock/partAt.
- Dashboard: interview-player.tsx, ONE player per interview, questions beside
  it, one download. Names: recordingFileName (shared), parts numbered.
- Audio uploads: streamed, no 20 s limit in the app; API requestTimeout 60 min
  for audio only (slow-requests.ts; everything else 5 min). In the app, send an
  account's work only with session.authorized(call, userId). Only FieldNotes'
  own answer counts as "uploaded". Mutation checks: 157 entries.
- App: tabs Home/Participants/Sync/Account + menu; src/ui/tokens.ts and
  src/ui/kit.tsx for every screen; one primary button per screen; 48 dp.
  "survey" = a form filled in, "interview" = a recorded conversation.
  `pnpm --filter @fieldnotes/mobile screens` photographs every screen
  (made-up server, e2e/fake-server.ts); look at them after changing the UI.
- Not testable here: real calls, locked screen, killed app (README checklist).
Phase 11b complete: void and erase surveys and interviews (README "Voiding and
erasing data", "Voiding and erasing (Phase 11b)"). Migration
20261221120000_void_and_erase.
- Void (voidedAt/voidedById/voidReason, reason 1-200) and Restore; Erase
  permanently (participant code or survey reference + password, 20/hour).
  Research leads of the project only (field workers 403, others 404).
- Append-only triggers allow an UPDATE of only the three void columns, and a
  DELETE only inside erase_collected_item() (transaction-local
  fieldnotes.erasing = the item's id). Only RemovalService calls it.
- Every read of Submission/Interview uses notVoided (packages/db/removal.ts)
  or a `// voided-ok: <why>` comment; void-filter.e2e.test.ts enforces it.
- ErasedItem tombstones (no content): sync answers `erased`, GET
  /sync/removed tells phones; the app forgets only sent work. FileToDelete +
  worker job delete-files (hourly too) remove audio after the commit.
- Analyses that may have read a changed item get outdatedAt; erase strips
  quotes (quotesRemoved). RemovalRecord logs who/what/when, never content.
- Mutation checks: 183 entries.
Phase 11c complete: app identity (README "Brand"). Edit only branding/*.svg;
`pnpm brand:build` (sharp, no network, deterministic; --check) writes every
PNG/ICO/SVG (apps/mobile/assets/brand, apps/web/src/app icons + OG image,
apps/web/public/icons and /brand, branding/out, branding/preview.png: look at
it after a change). `pnpm brand:use <name>` swaps in branding/alternatives/.
No text in any generated picture; the wordmark is live text in the system font.
- App: icon, adaptive icon (+ monochrome), splash (expo-splash-screen) all on
  #14532D; app/_layout.tsx keeps the splash until the session is known (5 s
  limit), fades, and sets the window background to the theme (expo-system-ui).
  Version 0.2.1 / versionCode 3; package org.fieldnotes.app unchanged.
- Dashboard: BrandMark (alt="", fixed size) in the header and on the signed-out
  pages; manifest.ts; metadataBase from PUBLIC_WEB_URL; proxy.ts lets the icon
  paths through without a session (CI checks each one); Dockerfile copies
  apps/web/public. Emails stay plain text (no images).
- Licence: AGPL-3.0-only (LICENSE), code and artwork.
No Phase 12 is planned: ask the user.
