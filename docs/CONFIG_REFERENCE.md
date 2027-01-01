# Configuration Reference

Discovery snapshot of `main@57055a5` (2026-11-26). **Names, defaults and scope only. No values.**
Part of the multi-client discovery: see [`PLATFORM_DISCOVERY.md`](PLATFORM_DISCOVERY.md) §4.

Labels: **V** = VERIFIED (read in code), **I** = INFERRED, **U** = UNKNOWN.
"Build" = baked into a JS bundle when the image is built. "Runtime" = read when the process starts.

## 1. Where configuration is read

| Layer | File(s) | Read by | When | Label |
|---|---|---|---|---|
| Django settings | `backend/project/settings.py` (python-decouple `config()`) | `django`, `worker` containers | runtime (process start) | V |
| Django env file (prod) | `backend/.env.prod` (gitignored; template `backend/.env.prod.example`) | `env_file:` in `docker-compose.prod.yml:40-41,69-70` | runtime | V |
| Django env file (dev) | `backend/.env` (gitignored; create it with `cp backend/.env.example backend/.env`) | `docker-compose.yml:28-29`, local `manage.py` | runtime | V |
| Compose variables | `./.env` next to `docker-compose.prod.yml` (template `.env.prod.example`) | Compose interpolation `${…}` | `docker compose` time | V |
| Compose-injected backend env | `docker-compose.prod.yml` backend environment anchor `backend_env` (`DB_*`, `REDIS_URL`, `CELERY_BROKER_URL`, `CLIENT_CONFIG_PATH`, `DEPLOY_CLIENT_SLUG`) | django, worker | runtime | V |
| Entrypoint env | `docker/backend/entrypoint.sh:8,12` | gunicorn / celery | runtime | V |
| Frontend build args | `scripts/release.py` (`plan`) → frontend/dashboard production Dockerfiles (`VITE_CLIENT`, `VITE_API_URL`) | Vite | **build** | V |
| Brand config | `clients/<slug>/brand.ts` selected by `VITE_CLIENT` (`frontend/vite.config.ts:8-10`, `dashboard/vite.config.ts:8-10`) | Vite + app code via `@client/brand` | **build** | V |
| Lookup data | DB tables in `settings_app` (editable in the dashboard *Settings* page) | API | runtime (DB) | V |
| Role definitions | `backend/accounts/roles.py:19+` applied by `setup_roles` / `accounts/apps.py` post-migrate | DB groups | migrate time | V |
| Host Nginx | `/etc/nginx/sites-available/*` (templates `deploy/nginx/*.conf`) | nginx | reload | V (templates) / U (live files) |

## 2. Backend environment variables (`backend/.env.prod`)

| Name | Default in code | Required in prod? | Read at | Notes | Label |
|---|---|---|---|---|---|
| `SECRET_KEY` | `''` → dev key if `DEBUG` or tests | **Yes** (startup fails without it, and with DEBUG=False also when it starts with `django-insecure-`, is shorter than 50 characters or has fewer than 5 distinct characters: Django's W009 criteria, enforced; the error names the rule, never the key) | `settings.py` (`SECRET_KEY`), `project/secret_key.py` | Also signs media URLs, HLS tokens and JWTs (SimpleJWT default `SIGNING_KEY=SECRET_KEY`). Rotation logs everyone out. Must be unique per client. | V |
| `DEBUG` | `False` | set `False` | `settings.py:20` | | V |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1` | **Yes** | `settings.py:30`; `backend/healthcheck.py:30` | Healthcheck uses the **first** entry as `Host`. | V |
| `DB_ENGINE` | sqlite3 | injected by compose | `settings.py:92` | | V |
| `DB_NAME` / `DB_USER` / `DB_PASSWORD` / `DB_HOST` / `DB_PORT` | sqlite file / empty | injected by compose (name/user/password from `./.env`, host `pgdb`, port `5432`) | `settings.py` (`DATABASES`) | | V |
| `DB_CONN_MAX_AGE` | `60` | optional | `settings.py:98` | No `CONN_HEALTH_CHECKS` (perf finding #7). | V |
| `REDIS_URL` | `''` (LocMem cache) | **Yes** in prod (shared throttles) | `settings.py:105-109` | Injected by compose. | V |
| `CELERY_BROKER_URL` | `= REDIS_URL` | injected | `settings.py:247-248` | Empty → tasks run eagerly in-process. | V |
| `LANGUAGE_CODE` | `ar` | optional | `settings.py` (`LANGUAGE_CODE`) | Django’s default language. | V |
| `TIME_ZONE` | `Africa/Cairo` | optional | `settings.py:119` | Also `CELERY_TIMEZONE`. | V |
| `THROTTLE_LOGIN_IP` | `20/min` | optional | `settings.py:153` | | V |
| `THROTTLE_LOGIN_FAIL_PHONE_IP` | falls back to `THROTTLE_LOGIN_PHONE`, then `10/hour` | optional | `settings.py:155-156` | failures only (`accounts/throttling.py:19+`) | V |
| `THROTTLE_LOGIN_PHONE` | `10/hour` | legacy alias | `settings.py:156` | | V |
| `THROTTLE_LOGIN_FAIL_PHONE` | `50/hour` | optional | `settings.py:157` | | V |
| `THROTTLE_REGISTER` | `10/hour` | optional | `settings.py:158` | | V |
| `THROTTLE_TOKEN_REFRESH` | `60/min` | optional | `settings.py:159` | | V |
| `THROTTLE_PASSWORD_CHANGE` | `10/hour` | optional | `settings.py:160` | | V |
| `THROTTLE_STUDENT_PASSWORD_RESET_STAFF` | `30/hour` | optional | `settings.py` | staff resetting students' passwords, per staff member | V |
| `THROTTLE_STUDENT_PASSWORD_RESET_STUDENT` | `5/hour` | optional | `settings.py` | staff resetting students' passwords, per student | V |
| `THROTTLE_TRACKING` | `120/min` | optional | `settings.py:161` | | V |
| `THROTTLE_MEDIA` | `300/min` | optional | `settings.py:162` | | V |
| `JWT_ACCESS_MINUTES` | `30` | optional | `settings.py:167` | | V |
| `JWT_REFRESH_DAYS` | `30` | optional | `settings.py:168` | rotation + blacklist on | V |
| `CORS_ALLOWED_ORIGINS` | `''` | **Yes** (SPAs fail without it when `DEBUG=False`) | `settings.py:178-179` | | V |
| `CSRF_TRUSTED_ORIGINS` | `''` | **Yes** for `/admin` | `settings.py:180` | | V |
| `AUTH_REFRESH_COOKIE` | `False` (off) | optional; turn on only after the web apps that support it are deployed (see below) | `settings.py` (`AUTH_REFRESH_COOKIE`) → `project/auth_cookie.py` | refresh token in an httpOnly cookie on the API host (SEC-6, PR 127/128, `docs/design/refresh-token-cookie.md`). Off: nothing changes and none of the cookie-mode settings exist. On: needs an explicit `CORS_ALLOWED_ORIGINS` and both origin lists below, or Django refuses to start; credentials are allowed on `/api/auth/` only (`accounts/middleware.py`); `/api/client-config/` sends `auth_refresh_cookie: true` only while it is on (`core/views.py`) | V |
| `AUTH_COOKIE_STUDENT_ORIGINS` | `''` (empty list) | **Yes** when `AUTH_REFRESH_COOKIE` is on; not read when off | `settings.py` → `project/auth_cookie.py` | comma-separated student web origin(s). Each must be a bare origin (`scheme://host[:port]`), https (unless `DEBUG`), listed in `CORS_ALLOWED_ORIGINS`, and not also in `AUTH_COOKIE_STAFF_ORIGINS` | V |
| `AUTH_COOKIE_STAFF_ORIGINS` | `''` (empty list) | **Yes** when `AUTH_REFRESH_COOKIE` is on; not read when off | `settings.py` → `project/auth_cookie.py` | comma-separated dashboard web origin(s); same rules as `AUTH_COOKIE_STUDENT_ORIGINS` | V |
| `SECURE_SSL_REDIRECT` | `True` (False under tests) | optional | `settings.py:186` | only when `DEBUG=False` | V |
| `SECURE_HSTS_SECONDS` | `0` (off) | recommended, in steps: `3600`, then `31536000` a week later (SERVER_CONTRACT §5.3) | `settings.py` (HTTPS hardening) | `DEBUG=False` only; negative or non-numeric stops startup | V |
| `SECURE_HSTS_INCLUDE_SUBDOMAINS` | `False` | optional | `settings.py` (HTTPS hardening) | | V |
| `SECURE_HSTS_PRELOAD` | — | **not read** | `settings.py` hard-codes `False` | preload is never enabled | V |
| `NUM_PROXIES` | `1` (`0` if DEBUG) | set per topology | `settings.py:196-197` | Must change if a CDN/ALB is added (AWS). | V |
| `UPLOAD_MAX_IMAGE_MB` / `UPLOAD_MAX_DOCUMENT_MB` / `UPLOAD_MAX_VIDEO_MB` | `8` / `50` / `2048` | optional | `settings.py:202-206` | Keep Nginx `client_max_body_size` in sync (`deploy/nginx/api.conf:8`). | V |
| `MEDIA_BACKEND` | `local` | optional | `settings.py:210` | `local` or `s3`. | V |
| `MEDIA_SIGNED_URL_TTL` | `900` s | optional | `settings.py` (media storage) | must be between `60` and `86400` s (24 h); a value outside stops startup. Empty (`MEDIA_SIGNED_URL_TTL=`) means the default; the same for `MEDIA_VIDEO_SIGNED_URL_TTL`. The media and HLS verifiers also refuse any URL whose expiry lies more than 24 h ahead | V |
| `MEDIA_VIDEO_SIGNED_URL_TTL` | `3600` s | optional | `settings.py` (media storage) | also HLS token and segment URL TTL (`courses/hls.py`). The lecture players renew it while a student watches (`/api/courses/<c>/lectures/<l>/playback/`, ~50 min, or once on a failed media request), so keep it above 10 min. Same bounds as `MEDIA_SIGNED_URL_TTL`: `60`–`86400` s, else startup stops; no player needs more than about an hour. | V |
| `MEDIA_USE_X_ACCEL` | `not DEBUG` | optional | `settings.py:214` | | V |
| `MEDIA_X_ACCEL_PREFIX` | `/protected-media/` | optional | `settings.py:215` | must match Nginx `internal` location | V |
| `AWS_PRIVATE_BUCKET` | — | **Yes if `MEDIA_BACKEND=s3`** | `settings.py:218` | | V |
| `AWS_PUBLIC_BUCKET` | `''` | optional | `settings.py:219` | | V |
| `AWS_S3_REGION_NAME` | `eu-central-1` | optional | `settings.py:220` | | V |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | `None` | only without an IAM role | `settings.py:227-228` | secret | V |
| `AWS_CLOUDFRONT_DOMAIN` / `AWS_CLOUDFRONT_KEY_ID` / `AWS_CLOUDFRONT_KEY` | `''` | optional | `settings.py` (`AWS_CLOUDFRONT_KEY`; empty key becomes `None`) | key is secret (PEM, `\n`-escaped) | V |
| `CLIENT_SLUG` | `captain-english` only with `DEBUG=True` or in tests; with `DEBUG=False`, no slug (neither key) is a startup error | optional in prod (compose passes `DEPLOY_CLIENT_SLUG`) | `settings.py` (`CLIENT['SLUG']`) | exposed by `/api/client-config/`; must equal `DEPLOY_CLIENT_SLUG` when both are set, or startup fails | V |
| `DEPLOY_CLIENT_SLUG` | `''` | set by `docker-compose.prod.yml` from `.env` `CLIENT_SLUG`; never set by hand | `settings.py` (`CLIENT['SLUG']`) | wins over `CLIENT_SLUG`; a different `CLIENT_SLUG` is a startup error | V |
| `CLIENT_BRAND_NAME` | `Captain English` | optional fallback for JSON `settings.brand_name` | `settings.py` (`CLIENT`, `_setting`) | exposed; no other backend use found | V |
| `CLIENT_LEGAL_NAME` | Arabic Captain English name | optional fallback for JSON `settings.legal_name` | `settings.py` (`CLIENT`, `_setting`) | exposed; no other backend use found | V |
| `CLIENT_CURRENCY` | `EGP` | optional | `settings.py` (`CLIENT`, `_setting`) | API fallback. Student prices, payment instructions and staff order amounts use build-time `brand.currency` (see handbook §8 for remaining EGP) | V |
| `CLIENT_PHONE_COUNTRY` | `EG` | optional | `settings.py:258` | drives `core/phone.py:38,55`; non-EG path is generic E.164-ish | V |
| `CLIENT_SUPPORT_EMAIL` | `''` | optional | `settings.py:259` | **not read anywhere** else | V |
| `PAYMENT_INSTAPAY` / `PAYMENT_WALLET` / `PAYMENT_INSTRUCTIONS` | `''` | optional (per client) | `settings.py:262-264` → `payments/serializers.py:71` | shown to students on unpaid orders | V |
| `DEFAULT_FROM_EMAIL` | `''` | — | `settings.py:266` | stored inside `CLIENT`, **not** Django's top-level setting; no email is sent anywhere | V |
| `CLIENT_CONFIG_PATH` | `''` (unset path = registry defaults) | set by `docker-compose.prod.yml` | `settings.py` → `core/client_config.py` | runtime config file: feature flags + non-secret settings, validated at startup. Replaces the four keys in `core/client_config.py` (`LEGACY_FLAG_ENV`), which are now a startup error. See `docs/FEATURE_FLAGS.md`. | V |
| `FEATURES_FILE_PATH` | `''` (every signed feature OFF) | optional | `settings.py` → `core/feature_entitlements.py` | signed flags file from the control plane; read at runtime, a bad file turns every feature OFF (never a startup error). See `docs/FEATURE_ENTITLEMENTS.md`. | V |
| `FEATURES_PUBLIC_KEY` | `''` (every signed feature OFF) | optional, **public** key, not a secret | `settings.py` → `core/feature_entitlements.py` | the control plane's Ed25519 public key (32 bytes, base64url). The private key is never on a server. | V |
| `LOG_LEVEL` | `INFO` | optional | `settings.py:277` | | V |
| `SENTRY_DSN` | `''` | optional | `settings.py` → `core/error_tracking.py` | empty = Sentry off, nothing sent. Set = every error is reported without personal data (`send_default_pii=False`, no request bodies, local variables, query strings, headers, cookies or user). `sentry-sdk` is in `requirements.txt`. Never active in the test runner | V |
| `SENTRY_ENVIRONMENT` | the client slug | optional | `settings.py` | Sentry `environment` tag | V |
| `SENTRY_TRACES_SAMPLE_RATE` | `0` (no tracing) | optional | `settings.py` → `core/error_tracking.parse_rate` | share of requests traced for performance (0–1; outside that range Django refuses to start). Errors are always sent at 100 % | V |
| `APP_VERSION` | `unknown` | optional | `settings.py` (Health endpoint) | Shown in detailed `/api/health/` and passed to Sentry as `release` when enabled. Release images bake the version into `/app/RELEASE_VERSION`, which wins over this variable (docs/RELEASES.md); the variable only matters for non-release builds. | V |
| `HEALTH_TOKEN` | `''` | optional, secret | `settings.py` (Health endpoint) | ≥ 32 chars or startup error. Header `X-Health-Token` → detailed `/api/health/`. | V |
| `INTERNAL_STATS_SECRET` | `''` | optional, secret | `settings.py` → `observability/views.py` | ≥ 32 chars or startup error. Empty = `GET /internal/stats/` disabled (404). Set: the reporting agent sends it in header `X-Internal-Stats-Secret` (constant-time compare); a missing or wrong value, or a request that came through the host Nginx, gets 404. The host Nginx never proxies `/internal` (`deploy/nginx/api.conf`); the agent reaches Django over the `internal_stats` network of `docker-compose.prod.yml`. | V |
| `DB_CONNECT_TIMEOUT` | `5` | optional | `settings.py` (`DATABASES` OPTIONS, PostgreSQL only) | Seconds before an unreachable DB fails (health check and requests). | V |
| `LOCAL_NATIONALITY_NAME` | `'مصرية'` via `getattr` | not an env var | `settings_app/models.py:22`, migrations 0002/0003 | Not defined in settings.py; would need a code change to set. | V |
| `SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD` | — | for `seed_admin` only | `accounts/management/commands/seed_admin.py:13-14` | secret | V |
| `GUNICORN_WORKERS` | `3` | recommended (`9` measured best on 4 vCPU) | `docker/backend/entrypoint.sh:8` | | V |
| `CELERY_CONCURRENCY` | `2` | optional | `docker/backend/entrypoint.sh:12` | | V |
| `DJANGO_SETTINGS_MODULE` | `project.settings` | — | `manage.py:9`, `wsgi.py`, `asgi.py`, `celery.py` | | V |

Constants that are **not** configurable but differ in practice per client: `DATA_UPLOAD_MAX_MEMORY_SIZE` /
`FILE_UPLOAD_MAX_MEMORY_SIZE` (`settings.py:200-201`), `PAGE_SIZE=20` (`settings.py:150`), password validators
(`settings.py:111-116`), `PUBLIC_PREFIXES` (`media_access/storage.py:52-57`), the HLS ladder (`courses/hls.py:31-36`). V

Refresh-token cookie mode (`AUTH_REFRESH_COOKIE`): with it on, `project/auth_cookie.py` refuses to start
(`ImproperlyConfigured`) with one of these messages (`<KEY>` is `AUTH_COOKIE_STUDENT_ORIGINS` or
`AUTH_COOKIE_STAFF_ORIGINS`):

- `AUTH_REFRESH_COOKIE needs an explicit CORS_ALLOWED_ORIGINS list.`
- `AUTH_REFRESH_COOKIE needs <KEY>: the student web origin(s).` (or `the staff web origin(s).`)
- `<KEY>: '<origin>' must be a bare origin (scheme://host[:port]).`
- `<KEY>: '<origin>' must be https when DEBUG is off.`
- `<KEY>: '<origin>' is not in CORS_ALLOWED_ORIGINS.`
- `An origin cannot serve both apps in cookie mode: [...].`

Rollout order: deploy web images that support cookie mode first (PR 128; the release after v1.2.0), with the switch
still off; then set `AUTH_REFRESH_COOKIE=True` and restart the API. Turning it back off needs only the switch and a
restart (design doc §3.1). V

## 3. Compose variables (`./.env`)

| Name | Default | Required | Used at | Label |
|---|---|---|---|---|
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | none | **Yes** (compose stops without them, `:?`) | `docker-compose.prod.yml` (pgdb, backend env); `deploy/backup.sh`, `deploy/restore.sh` (sourced); `scripts/server/deploy.sh` (dump) | V |
| `CLIENT_SLUG` | none (the `captain-english` default was removed in Epic E) | **Yes** | image names `edtech-frontend-<slug>` / `edtech-dashboard-<slug>`; deploy.sh checks the image label `io.edtech.client` | V |
| `REGISTRY_HOST` | none | **Yes** | image names `${REGISTRY_HOST}/edtech-*` in `docker-compose.prod.yml`; deploy.sh logs in to its host part (docs/IMAGE_ACCESS.md) | V |
| `REGISTRY_USER` | `CLIENT_SLUG` | optional | deploy.sh: registry account name (token on stdin) | V |
| `PUBLIC_API_URL` | none | optional, recommended | no longer a build arg (baked from `clients/<slug>/build.json`); deploy.sh refuses images whose `io.edtech.api-origin` label differs | V |
| `CLIENT_CONFIG_FILE` | `./client-config.json` | optional | bind mount of the runtime client config | V |
| `PLATFORM_VERSION` | none | set by deploy.sh per run, **not** in `.env` | image tags in `docker-compose.prod.yml`; recorded in `.deploy/current_version` | V |
| `BACKUP_DIR`, `KEEP_NIGHTLY`, `KEEP_PREDEPLOY`, `OFFSITE_CMD` | Captain keeps the script fallback `/root/backups`; `7`, `3`, empty | new servers set `BACKUP_DIR=/opt/edtech/<slug>/backups` | `deploy/backup.sh` (`DEST`); set in cron, matching setup’s `--backup-dir` | V |

Known gotcha (from the deploy guide `docs/TESTING_AND_DEPLOYMENT_GUIDE.md` §3.1): Compose interpolates `$` inside
`env_file` values, so a `SECRET_KEY` containing `$` is silently truncated unless escaped as `$$`. V (documented) / U (current prod state).

## 4. Frontend build-time variables

| Name | Default | App | Read at | Label |
|---|---|---|---|---|
| `VITE_API_URL` | `http://127.0.0.1:8000` fallback in several files (release images: `clients/<slug>/build.json` `apiOrigin`) | frontend + dashboard | e.g. `frontend/src/lib/format.ts:3`, `frontend/src/components/TrackerBridge.tsx:24`, `frontend/src/services/baseApi.ts` | V |
| `VITE_CLIENT` | `captain-english` in the vite configs (local dev); **required** in the release Dockerfiles | frontend + dashboard (vite config, not app code) | `frontend/vite.config.ts:8`, `dashboard/vite.config.ts:8` | V |
| `VITE_SENTRY_DSN` | unset = browser error reporting off, no SDK in the build (release images: `clients/<slug>/build.json` `errorReportingDsn`, passed only when set) | frontend + dashboard | `src/lib/errorReporting/index.ts` (docs/ERROR_MONITORING.md) | V |
| `VITE_PLATFORM_VERSION` | set from `PLATFORM_VERSION` in the release Dockerfiles; the reports' `release` (read only with a DSN) | frontend + dashboard | `src/lib/errorReporting/index.ts` | V |
| `CHOKIDAR_USEPOLLING` | unset | dev only | vite configs | V |
| `import.meta.env.PROD` | Vite built-in | frontend | `frontend/src/components/DevtoolsGuard.tsx:19` | V |

Local overrides in `frontend/.env.local` and `dashboard/.env.local` are untracked.

## 5. Brand config (`clients/<slug>/brand.ts`, typed by `clients/brand.types.ts`)

Public, bundled into JS. Field → actually consumed?

| Field | Consumed by | Label |
|---|---|---|
| ~~`slug`~~ | removed in G3: the folder name is the slug (`VITE_CLIENT` / `CLIENT_SLUG`) | V |
| `name.primary/accent` | `frontend/src/constants/siteConfig.ts:13`, auth logo, sidebars, template landing | V |
| `legalName`, `legalNameEn` | `siteConfig.ts:10-12` → legal pages, footer of template | V |
| `contact.phone/email/address/addressEn` | `frontend/src/lib/contact.ts`; `settings.contact` of the server wins | V |
| `contact.whatsapp`, `social.*`, `supportUrl` | `lib/contact.ts`, `siteConfig.ts` → legal pages contact list (`pages/legal/LegalSection.tsx`), student sidebar support link (supportUrl, else WhatsApp), `components/common/SocialLinks.tsx`, template and Mahmoud footers; render nothing when unset. HTTPS / phone format checked at build time by the plugin. Captain's landing `Footer.tsx` keeps its own placeholder `href: "#"` links | V |
| `meta.title/description/adminTitle/lang` | `clients/vite-brand-plugin.ts:15-25` (index.html) | V |
| `meta.staffLang` | `dashboard/src/i18n/index.ts`: the staff dashboard's language in a browser where nobody has switched it yet; `ar` or `en`, unset = `en` | V |
| `meta.dir` | template landing only; app uses i18n direction | V / I |
| `assets.*` | favicon via plugin; `logoDark` in the student sidebar, `iconmark` in auth and the template landing (`assets.logo` removed in G3: unused) | V |
| `colors.*` | plugin injects `--color-atlantic/--color-astral/--color-gold` and the `theme` overrides (`clients/vite-brand-plugin.ts`); `colors.cta` and the `--brand-*` vars removed in G3 (nothing read them) | V |
| `fonts.*` | **student app only.** `googleFontsHref` → `<link>` at `%BRAND_FONTS%` in `frontend/index.html` (plugin; must be `https://fonts.googleapis.com/…`); `body`/`display` → `--font-body`/`--font-display`. The staff dashboard keeps its own fonts (Alexandria/Marion in `dashboard/src/index.css`) and loads no brand font | V |
| `currency.*` | student: `formatPrice` / `payment.howToPay` via `currencyLabel()` (`frontend/src/lib/format.ts`: `symbolAr` in Arabic, `code` in English); dashboard: every money amount through `formatMoney` (`dashboard/src/lib/money.ts`: the same `currencyLabel()` rule, Latin digits in both languages; the price labels take `{{currency}}`) | V |
| ~~`features.*`~~ | removed: feature switches are runtime flags now (`docs/FEATURE_FLAGS.md`) | V |
| `copy.teamName`, `copy.rightsYear` | orders/checkout pages, template landing | V |

## 6. Runtime client config endpoint

`GET /api/client-config/` (`backend/core/views.py`, `client_config`) returns `slug, brand_name, legal_name, currency, phone_country, flags` publicly. Both SPAs read the flags through `src/lib/flags.ts` (`useFlag`). The container probes `/api/health/` (`backend/healthcheck.py`, `URL`). V

## 7. Secrets inventory (names only)

| Secret | Where it lives | Per-client? | Label |
|---|---|---|---|
| `SECRET_KEY` | `backend/.env.prod` | must be | V |
| `DB_PASSWORD` | `./.env` (and inside the Postgres volume) | must be | V |
| `AWS_SECRET_ACCESS_KEY`, `AWS_CLOUDFRONT_KEY` | `backend/.env.prod` (only if S3) | must be | V |
| `SEED_ADMIN_PASSWORD` | shell env at seed time | must be | V |
| HLS AES-128 keys | **database** column `courses_lecture.hls_key` (`backend/courses/models.py:180`), plaintext hex | per lecture | V |
| JWT signing | derived from `SECRET_KEY` (no separate `SIGNING_KEY` in `SIMPLE_JWT`, `settings.py:166-175`) | — | V |
| `SENTRY_DSN` | `backend/.env.prod` | optional | V |
| `HEALTH_TOKEN` | `backend/.env.prod` | optional (only for detailed `/api/health/` from outside) | V |
| `INTERNAL_STATS_SECRET` | `backend/.env.prod` (and the agent's env, platform PR A3/A4) | optional (only for the reporting agent's `/internal/stats/`); random, ≥ 32 chars, generated on the server, root 0600 | V |
| GitHub deploy credential | none on the server today (per deploy guide §3.3) | per server | V (doc) / U (live) |
