# Deploy checklist

Work through every item before a staging or production deployment. Variables are documented in `apps/api/.env.example`
and validated by `server/utils/env.ts`; background in `docs/ARCHITECTURE.md` and `docs/MIGRATIONS.md`. The free demo
deployment on Vercel, Supabase and Cloudflare R2 has its own step-by-step guide, `docs/DEPLOY_VERCEL.md`.

## Configuration

- [ ] `APP_ENV` is set explicitly (`production` or `staging`; the default is `development`).
- [ ] `NUXT_SESSION_COOKIE_SECURE=true` (or unset — the default is `true`). Never `false` outside local HTTP
      development and tests. The site is served over HTTPS.
- [ ] `NUXT_SESSION_PASSWORD` is a strong random secret of **at least 32 characters** (the schema minimum; prefer
      48+ random characters), unique per environment, stored in the platform's secret manager — never committed.
      Rotating it signs every user out.
- [ ] Session lifetime reviewed: sessions last **8 hours** (`nuxt.config.ts`, `runtimeConfig.session.maxAge`); the
      cookie holds identity only, and permissions/hotel access are re-read from the database on every request.
- [ ] `DATABASE_URL` points at the intended PostgreSQL 16 (or newer: Supabase runs 17) database; `DATABASE_POOL_MAX` (1–50, default 10) fits the
      database's connection limit times the number of server processes.
- [ ] `ALLOW_DEMO_SEED` is **unset or `false` in production** (the demo seed/reset then refuses `APP_ENV=production`).
- [ ] `DEMO_SIGN_IN_ENABLED` is **unset or `false` in production and in staging.** Production with `true` fails
      startup; staging with `true` starts but keeps the endpoint closed (404). Policy is still: off on both.
- [ ] No demo organization in production: `pnpm db:seed` is never run against a production database, and the public
      demo password is never used for a real account.
- [ ] Environment validated before traffic: the server starts (an invalid storage or demo setting stops startup),
      and the health check below answers 200 (the first database use validates `DATABASE_URL` and
      `NUXT_SESSION_PASSWORD`; an invalid value shows up there as 503).

- [ ] `PII_ENCRYPTION_KEYS` (key ring `id:base64key[,…]`, each 32 random bytes: `openssl rand -base64 32`) and `PII_LOOKUP_KEY` (≥ 32 random
      bytes) come from the secret manager, are unique per environment and are **backed up separately from the
      database**: encrypted personal data and TOTP secrets cannot be read without them. Rotation = prepend a new key
      and keep the old one until every value has been re-encrypted. Never change `PII_LOOKUP_KEY` (blind indexes
      would no longer match).
- [ ] `STAFF_2FA_ENFORCEMENT=required-roles` (production refuses to start otherwise). Users holding Super Admin or
      Hotel Manager (migration 0008 marks these roles in existing organizations) must enrol an authenticator app at
      their first login; plan who enrols first, and who holds `user.manage` to reset a lost device
      (`POST /api/users/:userId/2fa/reset`).
- [ ] `TRUST_PROXY=true` **only** when exactly one reverse proxy in front of the API sets `X-Forwarded-For`/`-Host`
      (the client IP for rate limiting is then the last `X-Forwarded-For` entry), and the API port is **not reachable
      except through that proxy** (otherwise a client could choose its own address). Without a proxy: `false`. Behind
      a proxy with `false`, every client shares one address and the per-address login limit applies to all of them.
- [ ] `TRUST_VISITOR_HEADER=true` **only** when the API is reachable solely through the frontends' proxy (Vercel
      Services: no public route into the API but the job tick); the client IP is then the proxy's `x-hajj-visitor-ip`
      header. Anywhere a client can reach the API directly: `false` (it could choose its own address).
- [ ] `ALLOWED_ORIGINS` lists the exact origins of the separate frontends (ops console, agency portal, public site)
      when they are not served from the API host; unset = same host only.
- [ ] Each frontend runs with `NUXT_API_PROXY_TARGET` = the API's internal origin (its allowed `/api/**` prefixes are
      forwarded there, so the session cookie stays first-party) and `NUXT_API_PROXY_TRUST_PROXY=true` only behind one
      proxy that sets `X-Forwarded-For`; the public site and the agency portal with `NUXT_PUBLIC_ORGANIZATION_SLUG` = the organization they
      sell for (the default is the demo organization: set it). The frontends set `X-Forwarded-For` to the visitor's address themselves, so the API runs with
      `TRUST_PROXY=true` and is reachable only through them (otherwise every visitor shares one address for the
      per-address limits).

- [ ] Customer sign-in by phone (public site) needs an SMS gateway: `SMS_DRIVER=webhook` with an `https` `SMS_WEBHOOK_URL`
      (and `SMS_WEBHOOK_TOKEN`); until then `disabled` makes the code request answer 503. `log` is refused outside
      development. The gateway receives `{ "to": "+9665…", "text": "…" }` and must answer 2xx (redirects are not
      followed). Set `SMS_ALLOWED_CALLING_CODES` to the countries actually served, size `SMS_HOURLY_LIMIT` /
      `SMS_DAILY_LIMIT` to the SMS budget (watch for the `[sms] … reached its … SMS budget` warning), and enable the
      bot check (`CAPTCHA_DRIVER=turnstile` + `CAPTCHA_SECRET`) before the public site opens.
- [ ] Customer sign-in by e-mail (D-P2-68) needs a sender: `EMAIL_DRIVER=smtp` with `SMTP_HOST`, `SMTP_PORT` (465 =
      TLS at once; any other port must offer STARTTLS, which is required), `SMTP_USER`, `SMTP_PASSWORD` and `EMAIL_FROM`
      ("Name <address>"; the name is also the site name in the e-mail) — e.g. Gmail with an app password
      (`docs/DEPLOY_VERCEL.md` step 5.4) — or `EMAIL_DRIVER=resend` with `RESEND_API_KEY` and an `EMAIL_FROM` on a
      domain verified in Resend (without one, Resend delivers only to its account owner). Until then `disabled` makes
      an e-mail code request answer 503; `log` is refused outside development. Size `EMAIL_HOURLY_LIMIT` /
      `EMAIL_DAILY_LIMIT` to the sender's quota, leaving room for booking messages, which are not counted in them (Gmail:
      about 500 recipients a day; Resend's free plan: 100), and above the per-client-address caps (20 an hour, 40 a
      day: otherwise one visitor's address could spend the budget alone; watch
      for `[email] … reached its … e-mail budget`), and check the function log for `[email] delivery failed: …` after
      the first sign-in.
- [ ] The public site needs `NUXT_PUBLIC_TURNSTILE_SITE_KEY` (its Turnstile site key). Whenever SMS or e-mail codes are
      enabled outside `APP_ENV=development` (`SMS_DRIVER=webhook`, `EMAIL_DRIVER=smtp` or `resend`), the API needs
      `CAPTCHA_DRIVER=turnstile` and `CAPTCHA_SECRET`; startup refuses otherwise (`server/utils/env.ts`).
- [ ] Each app reaches the API through its own `/api` proxy (`NUXT_API_PROXY_TARGET`), so its session cookie
      (`SameSite=Lax`) is first-party to the app's own host; the API itself need not be public.
- [ ] The reverse proxy in front caps request bodies at about 5 MB (`client_max_body_size` or equivalent) and has
      timeouts of at least 60 s: the API refuses JSON bodies over 1 MiB and uploads over 4 MB from their declared
      length, the frontends' proxy refuses bodies over an upload's size and gives up on the API after 60 s (on Vercel
      the platform's own 4.5 MB request limit applies, `docs/DEPLOY_VERCEL.md`).

## Database and migrations

- [ ] A database reached over a network uses TLS: `DATABASE_SSL=verify` (with `DATABASE_SSL_CA` when the provider's CA
      is not a public one, e.g. Supabase's), and no `sslmode` in `DATABASE_URL`. `off` only for a database on the
      same host or private network.

- [ ] The migrating role can run `CREATE EXTENSION btree_gist` — on PostgreSQL 13+ `btree_gist` is a trusted
      extension, so a non-superuser with `CREATE` privilege on the database may create it — **or** an administrator
      has pre-created it: `CREATE EXTENSION IF NOT EXISTS btree_gist;` in the target database. Never edit a
      migration to work around this.
- [ ] `pnpm db:check` and `pnpm db:drift` are clean on the commit being deployed (CI `static` job green).
- [ ] `pnpm db:migrate` has **succeeded before the new application version receives traffic**; a failed migration
      stops the deploy (the script exits non-zero). Migrations are forward-only.
- [ ] `pnpm rbac:sync` has run after the migrations: it upserts the permission catalog and gives every organization's
      built-in roles the permissions and 2FA flags of this release (additive and idempotent — it never removes a
      grant). Without it, permissions added by a release (e.g. Phase 2's `agency.manage`) are missing everywhere.
      It also resets the built-in roles' `requires_two_factor` flags to their definitions.
- [ ] Migrations `0020_review_indexes`, `0021_ended_booking_scans` and `0022_customer_email_sign_in` rewrite existing
      rows: passport image filenames become `passport.<ext>`, the scans of bookings already cancelled or expired lose
      their reading and become due for deletion at once, and customers' contact e-mails are trimmed and lower-cased (a
      malformed one is cleared; no code path ever wrote one — `select id, email from customer where email is not null;`
      lists them beforehand). They run with the normal migrations.
- [ ] Migration `0024_room_price_adjustment` takes an ACCESS EXCLUSIVE lock on `booking_price_line` (its unique
      constraint is rebuilt) and on `room` (a new column and a check, validated over every row): reads and writes of
      both tables wait until it commits (seconds on small tables). Run it at a quiet time, with no long-running
      transaction open on either table (it would wait behind one, and every query of them would queue behind it).
- [ ] No stored price exceeds 20,000 SAR per unit (`MAX_UNIT_HALALAS` = 2,000,000 halalas in
      `packages/contracts/schemas/bookingRules.ts`: the API refuses higher prices, the database does not). Run
      `select count(*) from rate where amount_halalas > 2000000;`, and the same on `price_quote` and `extra_bed_policy`;
      each must return 0 before the release.
- [ ] Database backups/point-in-time recovery are enabled by the database provider (`ARCHITECTURE.md` §19).

## Document storage

- [ ] `STORAGE_DRIVER` chosen for the host: `local` where the servers have a lasting disk, `s3` where they do not
      (functions, containers without a volume).
- [ ] With `local`: `STORAGE_LOCAL_DIR` is writable by the server process and on **persistent** storage (a mounted
      volume, not the container's ephemeral filesystem), shared by every server process that serves downloads.
- [ ] With `s3`: one **private** bucket (no public or `r2.dev` address), all five `S3_*` settings, an https endpoint,
      and a key limited to that bucket (Cloudflare R2: an Object Read & Write token for the bucket only; Supabase
      Storage keys reach every bucket of the project). `docs/DEPLOY_VERCEL.md` step 2 has both.
- [ ] Acknowledged: document bytes and the encrypted passport images live only in that directory or bucket (metadata
      in PostgreSQL). Database backups do not contain them; include them in the deployment's backup/restore plan, or
      accept that lost files make their documents fail to download (500 `DOCUMENT_FILE_MISSING`). The application
      ships no backup mechanism of its own.

## Background jobs (Phase 2)

- [ ] `JOBS_MODE` is set deliberately: `light` (default) in every API process **plus** at least one worker process
      (`pnpm --filter @hajj/api worker`, which works only the CPU-heavy tier, e.g. passport OCR), or `all` in a
      single-process deployment. `off`/`send` only where another process works the queues.
- [ ] Or, on a host with no always-on process (Vercel's free plan): `JOBS_MODE=send` everywhere, `JOBS_TICK_SECRET`
      set, and a scheduler calling `POST /api/jobs/tick` every few minutes (`docs/DEPLOY_VERCEL.md` step 7).
- [ ] The worker runs from source through `tsx` (a runtime dependency of `@hajj/api`): its deployment needs the sources and
      `node_modules`, not only the Nitro output.
- [ ] pg-boss creates and migrates its own `pgboss` schema on start: the database role must be allowed to create a
      schema in the application database (or the schema is created once by an administrator).

## Verification after the deploy

- [ ] `GET /api/health` → `200 {"status":"ok","db":"ok"}` (`503 {"status":"degraded","db":"down"}` means the database
      is unreachable or the environment is invalid). On Vercel the API is private and this route cannot be reached:
      check the sites instead (`docs/DEPLOY_VERCEL.md` step 8).
- [ ] The session cookie set by `POST /api/auth/login` carries `Secure`, `HttpOnly` and `SameSite=Lax`.
- [ ] Production and staging: `GET /api/public/demo-sign-in` answers 404.
- [ ] A state-changing request with a foreign `Origin` (e.g. `curl -X POST -H 'Origin: https://example.org'
      …/api/auth/logout`) answers 403 `CSRF_ORIGIN_MISMATCH`.

## Passport reading (Phase 2d)

- The worker process (`pnpm --filter @hajj/api worker`, it works the heavy tier only, whatever `JOBS_MODE` says) runs `booking.passport-read` (on Vercel's free plan the job tick's pass does: keep `PASSPORT_OCR=none` there). The API
  processes must be able to enqueue (`JOBS_MODE` light, send or all) or uploads answer 409 `PASSPORT_READING_UNAVAILABLE`.
- `PASSPORT_OCR=tesseract` in the worker only: install `tesseract.js` (and its English language data, or allow the
  first download) in the worker image. Without it every scan goes to manual entry.
- `PASSPORT_AI=anthropic` (+ `ANTHROPIC_API_KEY`, optional `PASSPORT_AI_MODEL`) sends unreadable passport images to
  an external service: enable only after the contract and data-region review (v7 §23 Q24), including zero-data
  retention and the server-side fallback models. Each organization must then also opt in
  (`PATCH /api/booking-settings {"passportAiAllowed": true}`); every sending is logged in `pii_access_log`.
- The daily `booking.details-reminder` job reminds bookers whose pilgrims' details are missing close to check-in, on
  their channel (D-P2-68): a text message to agencies and phone customers (`SMS_DRIVER`), an e-mail to customers who
  sign in by e-mail (`EMAIL_DRIVER`). It does nothing while neither is configured; a booker whose channel is off is
  logged and tried again the next day. It needs the light tier worked somewhere.
- The daily `booking.guest-data-retention` job erases pilgrims' details `guestDataRetentionMonths` (booking settings,
  default 24) after check-out: agree the period with the client's legal advice before go-live.
- The daily `booking.passport-retention` job (light tier) deletes passport images after their retention: some
  process must work the light tier (`JOBS_MODE` light or all), or images are kept beyond the PDPL period.
- Passport images are encrypted with `PII_ENCRYPTION_KEYS` like the other personal data: rotate keys by prepending.
