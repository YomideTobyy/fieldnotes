# FieldNotes on your VPS: first-time setup

A step-by-step guide for a beginner. Do the steps in order. Everything runs on
**your server**, as **root**, in an SSH session (aaPanel's own Terminal works
too). Nothing here needs your laptop except a browser and the phone.

What you will have at the end:

```
Internet ──HTTPS──> aaPanel's Nginx (ports 80/443, Let's Encrypt certificates)
                      ├─ fieldnotes.taiyeorija.com      -> 127.0.0.1:3102  web (dashboard)
                      └─ fieldnotes-api.taiyeorija.com  -> 127.0.0.1:3101  api
                                                             ├─ worker (exports, AI themes)
                                                             ├─ postgres  (no port: Docker-internal)
                                                             └─ redis     (no port: Docker-internal)
```

Only Nginx faces the internet. The apps listen on 127.0.0.1 (this server only),
and the database and Redis have no ports at all.

---

## 1. Point the two names at your server (DNS)

At the company that manages `taiyeorija.com`, add two **A records** with your
server's IP address:

| Name | Type | Value |
|---|---|---|
| `fieldnotes` | A | your server's IPv4 address |
| `fieldnotes-api` | A | your server's IPv4 address |

DNS can take from minutes to a few hours. Check from the server (both must
print your server's address before step 7):

```bash
getent hosts fieldnotes.taiyeorija.com fieldnotes-api.taiyeorija.com
```

## 2. Check Docker

```bash
docker version            # "Server:" must appear (the Docker service is running)
docker compose version    # v2.20 or newer
```

## 3. Get the code

```bash
mkdir -p /opt/fieldnotes
git clone https://github.com/YomideTobyy/fieldnotes.git /opt/fieldnotes
cd /opt/fieldnotes
```

All the commands below run in `/opt/fieldnotes`.

## 4. Create the production settings (.env.production)

```bash
cp .env.production.example .env.production
chmod 600 .env.production          # only root can read it
```

Make four random values, one for each secret (run the command four times):

```bash
openssl rand -base64 48 | tr -d '\n=' | tr '+/' '-_'; echo
```

Open the file and fill it in (`nano .env.production`; save with Ctrl+O, Enter;
leave with Ctrl+X):

- `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET`: the
  four random values (all different).
- `PLATFORM_OWNER_EMAIL`: **your own email**. The account that signs up with it
  becomes the platform owner (it manages accounts). Anyone else who signs up
  gets nothing special.
- `LEAD_SIGNUP`: keep `closed` (only you can start projects) unless you want
  strangers to run their own studies on your server.
- `PUBLIC_API_URL`: keep `https://fieldnotes-api.taiyeorija.com`.
- `PUBLIC_WEB_URL`: keep `https://fieldnotes.taiyeorija.com` (password reset
  links point there).
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`: leave
  all five empty for now. Then "Forgot password?" by email is **off**, and
  people ask their research lead for a reset link instead. To turn email on
  later, fill in all five with your mail provider's details (half of them is
  refused), run `./scripts/deploy.sh`, and press **Send test email** on the
  dashboard's Accounts page.
- `OPENAI_API_KEY`: empty for now (AI themes off), or your key. Every analysis
  is a paid request and sends participants' words to OpenAI: only with consent
  and ethics approval.

**Never** commit this file, paste it into a chat, or copy it to another server.
Keep a copy of the four secrets in your password manager: without
`POSTGRES_PASSWORD` you can't open your own database.

## 5. The first deploy

```bash
./scripts/deploy.sh
```

It builds the images (the first time takes 5-15 minutes), starts Postgres and
Redis, makes a backup, applies the database migrations, starts the apps and
waits until all of them report healthy. It ends with `Deployed <commit>. Done.`

If it stops with an error, read the lines just above it. The most common ones:

- `Invalid environment configuration ... JWT_SECRET: Still a placeholder`: a
  setting in `.env.production` is still `CHANGE_ME` or too short. Fix it, run
  `./scripts/deploy.sh` again.
- `.env.production can be read by other users`: run `chmod 600 .env.production`.

Check on the server itself:

```bash
curl -s http://127.0.0.1:3101/health        # {"status":"ok"}
curl -sI http://127.0.0.1:3102/login | head -1   # HTTP/1.1 200 OK
```

## 6. Keep the firewall as it is

Only SSH, 80, 443 and the aaPanel port stay open. **Don't** open 3101 or 3102:
they are only for Nginx on this server (and Docker publishes them on 127.0.0.1
only, so they stay unreachable from the internet even if a firewall rule is
wrong). From your laptop, this must fail:

```
curl -m 5 http://YOUR-SERVER-IP:3101/health      # must time out or be refused
```

## 7. Create the two sites in aaPanel, with HTTPS

Do this for **each** of the two names, `fieldnotes-api.taiyeorija.com` first:

1. **Website → Add site.** Domain: `fieldnotes-api.taiyeorija.com`. FTP: no.
   Database: no. PHP version: **Static** (pure static). Submit.
2. **The site's settings → SSL → Let's Encrypt.** Tick the domain, choose file
   verification, **Apply**. (It fails until the DNS from step 1 works.)
3. Still in **SSL**, switch on **Force HTTPS**.
4. **The site's settings → Config** (the Nginx configuration file). Inside the
   `server { ... }` block, below the lines aaPanel wrote for SSL and above the
   last `}`, paste the whole content of:
   - `deploy/nginx/fieldnotes-api.conf` for `fieldnotes-api.taiyeorija.com`
   - `deploy/nginx/fieldnotes-web.conf` for `fieldnotes.taiyeorija.com`

   (`cat deploy/nginx/fieldnotes-api.conf` prints it to copy.) **Save.** aaPanel
   checks the file; if it reports `duplicate location "/"`, delete aaPanel's own
   `location / { ... }` block (keep everything else) and save again.
5. Repeat 1-4 for `fieldnotes.taiyeorija.com` with `fieldnotes-web.conf`.
6. Optional, once everything works for a few days: turn on **HSTS** in each
   site's SSL tab (browsers then refuse plain HTTP for that name for a long
   time, so only after HTTPS works reliably).

Certificates renew by themselves (aaPanel does it). The `/.well-known/` folder
that Let's Encrypt uses keeps working with these settings.

## 8. Backups every night, and a restore test

1. **Cron → Add task.** Type: **Shell script**. Name: `FieldNotes backup`.
   Period: daily, 02:30. Script:

   ```bash
   cd /opt/fieldnotes && ./scripts/backup.sh >> /www/backup/fieldnotes/backup.log 2>&1
   ```

2. Run it once now (aaPanel's **Execute** button, or the command above), then
   look at the result: `ls -l /www/backup/fieldnotes/`. A folder
   `fieldnotes-YYYYMMDD-HHMMSS` holds `database.dump`, `storage.tar.gz`,
   `row-counts.txt` and `SHA256SUMS`, readable by root only. Backups older than
   14 days are deleted (`BACKUP_KEEP_DAYS`).
3. **Test a restore** (safe: it uses a scratch database and a scratch volume,
   then deletes them; your live data is not touched):

   ```bash
   ./scripts/restore.sh --test /www/backup/fieldnotes/latest
   ```

   It must end with `RESTORE TEST PASSED`. Do this again **every month**, and
   after every big change. A backup you have never restored isn't a backup.
4. Keep a copy **off this server** too (if the server dies, its backups die
   with it): download the newest folder now and then (aaPanel's file manager),
   or use aaPanel's remote storage plugins.

To restore for real after a disaster (it asks you to type a confirmation, makes
a safety backup of the current state first, and replaces the live data):

```bash
./scripts/restore.sh --to-production /www/backup/fieldnotes/fieldnotes-YYYYMMDD-HHMMSS
```

---

## First launch checklist

Do these in this order, the first time:

1. [ ] `.env.production` filled in and `chmod 600` (step 4). `PLATFORM_OWNER_EMAIL`
       is **your** email.
2. [ ] `./scripts/deploy.sh` ends with `Deployed ... Done.` (step 5). It started
       the stack and ran the migrations (`./scripts/migrate.sh` alone does only
       the migrations).
3. [ ] Both sites in aaPanel with Let's Encrypt and Force HTTPS (step 7).
4. [ ] **Health over HTTPS**, from your laptop's browser or terminal:
       `https://fieldnotes-api.taiyeorija.com/health` shows `{"status":"ok"}`.
5. [ ] **Register the platform owner first**: open
       `https://fieldnotes.taiyeorija.com/signup` and sign up with exactly the
       email in `PLATFORM_OWNER_EMAIL`. After signing in, the top bar shows
       **Accounts**: that's how you know you are the platform owner. Do this
       before telling anyone the address.
6. [ ] **Sign-up**: with `LEAD_SIGNUP=closed`, other people can still create an
       account (to join a project with a code) but can't start projects. If
       you want nobody to be able to start projects except you, leave it
       `closed`. (Changing it later: edit `.env.production`, then
       `./scripts/deploy.sh`.)
7. [ ] **Dashboard login**: sign out, sign in again, create a project, turn on
       its join code (Team page; the page also shows the server address for
       the app).
8. [ ] **The phone app against the real API**: install the production APK
       (README, "Deploying to a VPS with aaPanel" → the app), sign up in the
       app, join the project with the code, download the forms, fill in a
       survey, record a short interview, and check it appears on the dashboard.
9. [ ] Backups: cron task added, one backup made, restore test passed (step 8).
10. [ ] **Password recovery**: `deploy.sh` printed whether email is on. If you
       set the `SMTP_` settings, press **Send test email** (Accounts page) and
       check your inbox (and spam folder).

---

## Later: updating to a new version

```bash
cd /opt/fieldnotes && ./scripts/deploy.sh
```

It fetches the newest `main`, builds, backs up, migrates, restarts and checks.
If the new version isn't healthy, it starts the previous version again by
itself and tells you.

### Updating to Phase 9 (accounts and password recovery)

If your server ran Phase 8, add one setting before deploying, or the API,
worker and dashboard refuse to start (and the deploy rolls back by itself):

```bash
cd /opt/fieldnotes
git pull --ff-only                   # only to see the new example file
nano .env.production
```

Add this line (the dashboard's address; reset links point there):

```
PUBLIC_WEB_URL=https://fieldnotes.taiyeorija.com
```

Optionally add the five `SMTP_` lines from `.env.production.example` too
(empty = "Forgot password?" by email stays off). Then:

```bash
./scripts/deploy.sh
```

It backs up, applies the new migrations (three, counting Phase 9g's), and at
the end prints `Password recovery by email: on` or `OFF`.

Phase 9g needs nothing extra: `PLATFORM_OWNER_EMAIL` is already required. A
reset link you (the platform owner) made before updating stops working.

### Updating to Phase 10 (preferences, email change, AI switches)

No new setting is needed. Run the normal update:

```bash
cd /opt/fieldnotes
./scripts/deploy.sh
```

It backs up, applies one migration (it only adds tables) and restarts.

**AI themes are off afterwards, for every project**, even with a key in
`.env.production`. To use them:

1. You (platform owner): **Accounts**, open **AI themes**, press **Turn on AI
   themes**. If the button is grey, no key is set: the page names the setting.
   The same section has the daily limit (5 analyses per project in 24 hours).
2. Each project's research lead: the project's **Settings**, **AI themes**:
   read and tick the confirmation about consent and ethics, then turn it on.
   Who did it, and when, is kept for every project member to see.

If you change your own email address on the Account page, also change
`PLATFORM_OWNER_EMAIL` in `.env.production` to the new one and run
`./scripts/deploy.sh` again. Otherwise the script below looks for the old one.

### Updating to the undo link for email changes

No new setting is needed. The normal update does everything (one migration,
which only adds things):

```bash
cd /opt/fieldnotes
./scripts/deploy.sh
```

After someone changes their email address, the old address now gets a link that
undoes it for 3 days. Whoever is signed in to the account can switch that link
off ("Lock this change now"), but only from 24 hours after the email was sent, so a
stolen account is easiest to get back on the first day. If someone tells you their account was taken: press
**Deactivate** on the Accounts page, let them use that link, and only then
press **Reactivate**. If **you** undo a change of your own address, check that
`PLATFORM_OWNER_EMAIL` in `.env.production` names the address you have again.

### Updating to Phase 11 (one recording per interview, the new app)

No new setting, and nothing to change in aaPanel or Nginx. **The server first,
then the phones:**

```bash
cd /opt/fieldnotes
./scripts/deploy.sh
```

It backs up, applies one migration (one empty column) and restarts. Then, on
your own computer, build the new app with `pnpm mobile:apk:production` and
install it over the old one (version 0.2.0). Sign-ins and unsent work stay on
the phone; still, send everything first. Then do the five checks under "Try
this once on a real phone" in the README ("The Android app").

### Updating to Phase 11b (voiding and erasing)

No new setting, and nothing to change in aaPanel or Nginx. **The server first,
then the phones:**

```bash
cd /opt/fieldnotes
./scripts/deploy.sh
```

It backs up, applies one migration (`20261221120000_void_and_erase`: new empty
columns and tables, and new versions of the database's append-only rules) and
restarts. The migration reads the surveys and interviews tables once to check
the new rules; with a few thousand rows that takes well under a second, and
while it runs uploads wait a moment. Afterwards, build the new app with
`pnpm mobile:apk:production` and install it over the old one: it hides what was
voided or erased. Older apps keep working without that.

Remember what erasing cannot reach: your nightly backups keep an erased item
until they are deleted (`BACKUP_KEEP_DAYS`, 14 days by default). If you ever
restore an older backup, erased items come back; erase them again.

## If you forget your own password (platform owner)

Nobody can reset the platform owner's password from the dashboard, so there
is a script for it on the server. It works only for the account whose email
is `PLATFORM_OWNER_EMAIL` in `.env.production`, and refuses any other email:

```bash
cd /opt/fieldnotes
./scripts/reset-owner-password.sh
```

It asks for your platform owner email (exactly the one in
`PLATFORM_OWNER_EMAIL`), then the new password twice. Nothing
appears while you type the password; that's on purpose. It signs you out
everywhere and writes "Reset on the server (owner recovery script)" in the
password reset record (your Account page shows it). The api container must
be running.

Everyone else who forgets a password:

- a **field worker**: their research lead opens the project's **Team** page and
  presses **Reset link** next to their name, then sends them the link (it
  works once, for 24 hours). This works only if the lead leads every project
  that person is in.
- with the `SMTP_` settings filled in, **anyone**: **Forgot password?** on the
  sign-in page emails them a link (works for 1 hour). You (the platform owner)
  can also press **Send reset email** on their page under **Accounts**: the same
  email goes to their own address. You never see the link, and they see that
  you asked.
- you can't make links or set anyone's password yourself. Without email,
  research leads (and people in projects with different leads) can't recover a
  forgotten password, so set up email before you rely on the server.

## Useful commands

```bash
cd /opt/fieldnotes
C="docker compose -f docker-compose.prod.yml --env-file .env.production"
$C ps                       # what runs, and is it healthy
$C logs --tail 100 api      # the API's last log lines (also: worker, web, postgres)
$C logs -f web              # follow the dashboard's log (Ctrl+C to stop)
$C restart worker           # restart one app
./scripts/migrate.sh        # only apply migrations (deploy.sh does it for you)
./scripts/backup.sh         # a backup now
./scripts/reset-owner-password.sh   # forgot the platform owner's password
```

Never run `prisma migrate dev`, `prisma migrate reset` or `prisma db push` on
the server: they can create migrations or wipe the database. Only
`./scripts/migrate.sh` (which runs `prisma migrate deploy`).

## If something goes wrong

- **502 Bad Gateway** in the browser: Nginx can't reach the app. Check
  `$C ps` (is `api`/`web` healthy?) and `$C logs --tail 100 api`.
- **An app restarts again and again**: `$C logs --tail 100 <app>`; usually a
  setting in `.env.production` (the message names it).
- **The phone can't connect**: in the app the server address must be exactly
  `https://fieldnotes-api.taiyeorija.com`. The production app refuses plain
  `http://`.
- **The server is out of memory** (`free -h`): the stack uses at most about
  3.5 GB (limits in `docker-compose.prod.yml`); aaPanel and other sites need
  the rest.
- **Disk space** (`df -h`): old images pile up after many deploys;
  `docker image prune` removes the unused ones (never `docker volume prune`:
  that deletes data).
