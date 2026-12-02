# Production deploy runbook (pilot, no custom domain)

Pilot layout: everything is served from `https://<project>.vercel.app`. The browser calls `/api/*` on that same origin; `frontend/proxy.ts` forwards it to `https://<fly-app>.fly.dev` and adds two headers: `X-Vapas-Proxy-Secret` (Fly refuses any request without it, except `/health` and `/ready`) and `X-Vapas-Client-IP` (taken from Vercel's `x-real-ip`; client-sent copies are dropped). The refresh cookie is `HttpOnly; Secure; SameSite=Strict; Path=/api/auth`. Uploads go straight from the browser to R2 with presigned URLs; R2 CORS allows only the Vercel URL. Email: Gmail SMTP. Cost: Fly.io only (2 small machines in `bom`); everything else on free tiers.

The owner runs every command; Claude only reads pasted output. Never paste secrets; if one shows up in output, rotate it.

Conventions:
- `<project>`: the Vercel project name (step 1). `<fly-app>`: the Fly app name, for example `vapas-api`.
- All secret values live in `C:\vapas-private\prod.env`, a filled-in copy of `deploy/production.env.example`. Never committed, pasted or screenshotted. Keep an offline backup (the KEK cannot be recovered).
- Production env in one PowerShell window (never your normal one), for local scripts:
  ```powershell
  Set-Location C:\vapas-private
  Get-Content C:\vapas-private\prod.env | Where-Object { $_ -match '^[A-Z_]+=' } | ForEach-Object { $name, $value = $_ -split '=', 2; Set-Item "env:$name" $value }
  ```
  Run scripts from `C:\vapas-private` as `uv run --project C:\Users\agarw\code\vapas\backend python <script>` so the repo's local `.env` is never mixed in. Close the window afterwards.

## Status

| # | Step | Status |
|---|---|---|
| 1 | Accounts, Vercel project name, Fly spending check | not started |
| 2 | Secrets generated and placed | not started |
| 3 | Database, roles, migrations, check script | not started |
| 4 | R2 bucket, lifecycle, CORS | not started |
| 5 | api + worker on Fly bom | not started |
| 6 | Frontend on Vercel with the /api proxy | not started |
| 7 | Gmail SMTP + test send | not started |
| 8 | RBI PDFs ingested in production | not started |
| 9 | Production smoke test | not started |
| 10 | Sentry, uptime and Supabase keepalive | not started |
| 11 | Backups + restore check | not started |
| 12 | Kill switch on and off | not started |
| 13 | First invite codes generated (not sent) | not started |

## 1. Accounts, Vercel project name, Fly spending check

- What: create the accounts (2FA on every one), fix the app URL, and put a cost guard on the only paid service.
- How:
  1. Sign up: Fly.io (payment method required), Supabase (Free), Vercel (Hobby, sign in with GitHub), Cloudflare (Free, for R2; R2 asks for a payment method even on the free tier), Upstash (Free), Sentry (Developer, free).
  2. Vercel: Add New, Project, import the GitHub repo, Root Directory `frontend`, project name e.g. `vapas`. Deploy once (it works without the API). Note the production URL `https://<project>.vercel.app` shown on the project page.
  3. Fly: `winget install --id Fly-io.flyctl -e`, then `fly auth login`.
  4. Fly spending check: in the Fly dashboard, Billing, look for a usage or spending alert and set it at a monthly amount you accept. If your dashboard has no such option, tell me; the fallback is your card's own spend alerts plus a weekly look at Billing, Current usage.
- Expected: logins work; the Vercel URL opens the VAPAS home page.
- Verify: paste `fly auth whoami` (shows only your email; skip if you prefer) and the Vercel URL.
- Roll back: delete the Vercel project.

## 2. Secrets

- What: values only you hold.
- How:
  ```powershell
  New-Item -ItemType Directory -Force C:\vapas-private | Out-Null
  Copy-Item C:\Users\agarw\code\vapas\deploy\production.env.example C:\vapas-private\prod.env
  python -c "import secrets; print('JWT_SECRET=' + secrets.token_urlsafe(48))" | Add-Content C:\vapas-private\prod.env
  python -c "import secrets; print('PROXY_SHARED_SECRET=' + secrets.token_urlsafe(48))" | Add-Content C:\vapas-private\prod.env
  python -c "import os, base64; print('KEK_KEYS={\"1\":\"' + base64.b64encode(os.urandom(32)).decode() + '\"}')" | Add-Content C:\vapas-private\prod.env
  python -c "import secrets; print('# app db password: ' + secrets.token_urlsafe(24)); print('# worker db password: ' + secrets.token_urlsafe(24))" | Add-Content C:\vapas-private\prod.env
  ```
  In Notepad, delete the placeholder `JWT_SECRET=`, `PROXY_SHARED_SECRET=` and `KEK_KEYS=` lines near the top (keep the generated ones at the bottom), set `PUBLIC_APP_URL=https://<project>.vercel.app` and `SENTRY_DSN=` (empty until step 10). Fill the rest in steps 3-7.
- Where each goes: all of `prod.env` goes to Fly secrets (step 5). `PROXY_SHARED_SECRET` also goes to Vercel as `VAPAS_PROXY_SECRET` (step 6). Nothing goes in the repo.
- Expected: after step 7, `Select-String -Path C:\vapas-private\prod.env -Pattern 'SET-IN-FLY|example|PROJECT|YOUR-GMAIL'` prints nothing.
- Verify: the API refuses to start with `local-only`/`change-me` values, a custom IP header without `PROXY_SHARED_SECRET`, or `LLM_FALLBACK_ENABLED=true`.
- Roll back: a new KEK needs `KEK_KEYS={"1":"old","2":"new"}` plus `KEK_ACTIVE_VERSION=2`, never a plain replacement. A new proxy secret must be set on Fly and Vercel together.

## 3. Database (Supabase Free, Mumbai)

- What: Postgres in `ap-south-1`, two restricted roles, schema, RLS check.
- How:
  1. Supabase, New project, Region South Asia (Mumbai), Free plan. Save the database password in `prod.env` as a comment.
  2. Connect: copy the direct connection (port 5432) or the session pooler host. Never the transaction pooler (port 6543).
  3. Roles (`winget install --id PostgreSQL.PostgreSQL.16 -e` for `psql`):
     ```powershell
     psql "postgresql://postgres:<db password>@<host>:5432/postgres?sslmode=require" -v app_password="<app db password>" -v worker_password="<worker db password>" -f C:\Users\agarw\code\vapas\infra\postgres\roles.sql
     ```
  4. Fill `DATABASE_URL` (vapas_app), `WORKER_DATABASE_URL` (vapas_worker), `MIGRATION_DATABASE_URL` (postgres), all `postgresql+asyncpg://...:5432/postgres`.
  5. Migrations, in a production-env window: `uv run --project C:\Users\agarw\code\vapas\backend alembic -c C:\Users\agarw\code\vapas\backend\alembic.ini upgrade head` (the Fly release command repeats this on every deploy).
  6. Check: `uv run --project C:\Users\agarw\code\vapas\backend python C:\Users\agarw\code\vapas\backend\scripts\check_database.py`
- Expected: `ALTER ROLE` twice; the check prints 9 `PASS` lines and `all 9 checks passed` (names only, never data).
- Verify: paste the check output. If `owner_bypasses_rls` or `definer_functions_bypass_rls` fails, stop: record it in `docs/blockers.md` and we decide together.
- Roll back: `alembic downgrade -1` per migration; a fresh Supabase project if roles are wrong.
- Free-plan limits: the project pauses after a period of inactivity (step 10 adds a daily check); backups are limited (step 11).

## 4. R2 bucket, lifecycle, CORS

- What: private bucket; the sweeper deletes raw files within 1 hour, lifecycle after 1 day; browser uploads only from the Vercel URL.
- How:
  1. Cloudflare, R2, Create bucket `vapas-raw`, location Automatic.
  2. R2, Manage API tokens, Create: Object Read & Write, bucket `vapas-raw` only. Fill `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_ENDPOINT_URL=https://<account-id>.r2.cloudflarestorage.com`.
  3. Production-env window: `uv run --project C:\Users\agarw\code\vapas\backend python C:\Users\agarw\code\vapas\backend\scripts\configure_bucket.py`
- Expected: `bucket vapas-raw: browser uploads from https://<project>.vercel.app, raw uploads expire after 1 day(s)`.
- Verify: R2, bucket, Settings: CORS lists only that origin; the lifecycle rule exists.
- Roll back: delete the rules and re-run the script.

## 5. api and worker on Fly (bom)

- What: one image, two machines (api `shared-cpu-1x` 512 MB, worker `shared-cpu-1x` 1 GB); the release command runs migrations and loads rule quotes; the worker runs the raw-file sweeper.
- Before: `prod.env` has the Gmail values from step 7.1-7.2 (the API refuses to start without a mail sender).
- How (repo root):
  ```powershell
  fly launch --no-deploy --copy-config --name <fly-app> --region bom
  Get-Content C:\vapas-private\prod.env | Where-Object { $_ -match '^[A-Z_]+=' } | fly secrets import --stage
  fly deploy
  fly scale count api=1 worker=1
  ```
  If `fly launch` changes `app =` in `fly.toml`, tell me (it then goes through `commit_plan.md`).
- Expected: release command prints `stored N clauses`; both machines healthy.
- Verify:
  ```powershell
  fly status
  curl.exe -s https://<fly-app>.fly.dev/ready
  curl.exe -s -o NUL -w "%{http_code}" https://<fly-app>.fly.dev/intake
  fly logs --no-tail | Select-String "worker started|sweep_raw_files"
  ```
  `/ready` shows `"status":"ready"`; `/intake` directly on Fly prints `403` (no proxy secret); the worker log shows `worker started` and, within 10 minutes, `maintenance finished` for `sweep_raw_files`.
- Roll back: `fly releases`, then `fly deploy --image <previous image>`.
- No capacity in `bom`: use `sin` and record it in `docs/decisions_log.md`.

## 6. Frontend on Vercel with the /api proxy

- What: the same-origin proxy that makes the login cookie work without a domain.
- How: Vercel project, Settings, Environment Variables, scope Production:
  - `NEXT_PUBLIC_API_URL` = `/api`
  - `NEXT_PUBLIC_UPLOAD_ORIGIN` = `https://<account-id>.r2.cloudflarestorage.com`
  - `NEXT_PUBLIC_INVITE_ONLY` = `true`
  - `VAPAS_API_ORIGIN` = `https://<fly-app>.fly.dev`
  - `VAPAS_PROXY_SECRET` = the `PROXY_SHARED_SECRET` value from `prod.env` (mark it Sensitive)
  Then Deployments, latest, Redeploy.
- Expected: build succeeds.
- Verify:
  ```powershell
  curl.exe -s https://<project>.vercel.app/api/intake
  curl.exe -sI https://<project>.vercel.app/en | Select-String "content-security-policy"
  ```
  First prints `{"intake":"open"}` (through the proxy); the CSP shows `connect-src 'self' https://<account-id>.r2.cloudflarestorage.com`. The signup page shows the invite code field.
- Roll back: Deployments, previous one, Promote to Production.
- Preview deployments have other URLs; login works only on the production URL.

## 7. Email via Gmail SMTP

- What: verification and reminder mail from `VAPAS <your gmail>`.
- How:
  1. Recommended: a separate Gmail account for VAPAS, so pilot users never see your personal address. Turn on 2-Step Verification, then Google Account, Security, App passwords, create one named `vapas-prod`.
  2. In `prod.env`: `SMTP_USERNAME=<gmail>`, `SMTP_PASSWORD=<app password>`, `EMAIL_FROM=VAPAS <<gmail>>`.
  3. If Fly is already deployed: `Get-Content C:\vapas-private\prod.env | Where-Object { $_ -match '^(SMTP_USERNAME|SMTP_PASSWORD|EMAIL_FROM)=' } | fly secrets import`
- Expected: secrets import restarts the machines.
- Verify: create one owner invite (step 13 command with `--count 1 --cohort owner`), sign up at `https://<project>.vercel.app/en/signup` with your own address. The mail arrives; Gmail "Show original" shows `SPF: PASS` and `DKIM: PASS` for gmail.com. Paste only those lines.
- Limits: Gmail caps daily sending (a few hundred messages for a normal account); enough for a 10-20 person pilot. Revoke the app password if it leaks.
- Roll back: revoke the app password; switch to a transactional provider later (needs a domain).

## 8. RBI source PDFs in production

- How (production-env window):
  ```powershell
  uv run --project C:\Users\agarw\code\vapas\backend python C:\Users\agarw\code\vapas\backend\scripts\ingest_rbi.py --pdf rbi.dpss_629_2019=<path> --pdf rbi.rbios_2026=<path> --pdf rbi.rbios_2021=<path>
  ```
- Expected: `stored N clauses`; a hash mismatch aborts without writing.
- Verify: in the app, a finding's rule link shows the quote.
- Roll back: re-run with the correct PDFs.

## 9. Production smoke test (synthetic statement only)

- How: generate a synthetic statement locally (I give the exact `gen_synthetic_statements.py` arguments at this step). With the owner account from step 7: upload, wait for the finding, open the claim, create a case, draft and approve the bank letter, press "Looks right".
- Expected: a claim with an amount and an RBI citation; "not legal advice" on the letter; the case shows the 30-day wait and the deadline. Reloading the page keeps you logged in (proves the `/api/auth` cookie).
- Verify: pass/fail per step. Then Settings, Delete my data; `fly logs` shows no narration or email text.

## 10. Sentry, uptime and Supabase keepalive

- How:
  1. Sentry, Create project, Python/FastAPI; set `SENTRY_DSN` in `prod.env`, then `Get-Content C:\vapas-private\prod.env | Where-Object { $_ -match '^SENTRY_DSN=' } | fly secrets import`.
  2. GitHub repo, Settings, Secrets and variables, Actions, Variables tab, New repository variable `VAPAS_APP_URL` = `https://<project>.vercel.app`. Then Actions, keepalive, Run workflow.
- What the keepalive does: once a day it calls `/api/ready`, which queries Postgres, Redis and R2. A failed run emails you, so it is also the uptime alert. The worker also queries Postgres every second, so the database is never idle while Fly runs.
- Expected: the keepalive run is green; Sentry shows the `api` and `worker` environment after restart.
- Verify: paste the keepalive run status. If Supabase ever emails a pause warning, tell me.
- Caveat: GitHub disables scheduled workflows after 60 days without repository activity; any push re-enables them.
- Roll back: `fly secrets unset SENTRY_DSN`; delete the variable.

## 11. Backups and one restore check

- How: Supabase, Database, Backups: note what the Free plan lists. Whatever it shows, keep our own copy weekly: `pg_dump "<MIGRATION url without +asyncpg>" -Fc -f C:\vapas-private\backups\vapas_<date>.dump` (the file holds encrypted user data; keep it in `C:\vapas-private` only). Restore check: `docs/runbook.md` section 1 "Restore drill" against a local database.
- Expected: the drill reports `0 mismatched`.
- Verify: paste the drill's last line.

## 12. Kill switch

- How:
  ```powershell
  fly secrets set KILL_SWITCH=true
  curl.exe -s https://<project>.vercel.app/api/intake
  fly secrets set KILL_SWITCH=false
  curl.exe -s https://<project>.vercel.app/api/intake
  ```
  While on, try a signup.
- Expected: `{"intake":"paused"}` and the signup page says "New signups and uploads are paused..."; then `{"intake":"open"}`. Each change restarts the machines (under a minute).
- Real incident: also `fly scale count worker=0`, then `docs/privacy.md` section 7.

## 13. First invite codes (generated, not sent)

- How (production-env window):
  ```powershell
  uv run --project C:\Users\agarw\code\vapas\backend python C:\Users\agarw\code\vapas\backend\scripts\create_invites.py --count 20 --cohort wave1 --max-uses 1 --expires-days 30 | Set-Content C:\vapas-private\invites_wave1.txt
  ```
- Expected: nothing in the terminal; `(Get-Content C:\vapas-private\invites_wave1.txt).Count` prints 20. Never paste the codes.
- Roll back: `UPDATE invite_codes SET expires_at = now() WHERE cohort = 'wave1'` as the owner role.

Invites are sent only after the owner real-data check (Phase E).
