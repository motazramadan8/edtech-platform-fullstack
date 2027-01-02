"""Django settings.

All environment-specific values come from environment variables (python-decouple).
Production safety rules:
  * DEBUG defaults to False.
  * SECRET_KEY is mandatory when DEBUG is False (no insecure fallback in production) and must
    pass Django's W009 strength criteria (project/secret_key.py).
  * CORS / CSRF origins are explicit lists in production.
See docs/TESTING_AND_DEPLOYMENT_GUIDE.md for the full variable reference.
"""
import re
import sys
from datetime import timedelta
from pathlib import Path

from decouple import Csv, config
from django.core.exceptions import ImproperlyConfigured

from core.error_tracking import init_error_tracking, parse_rate

from project.release import read_release_version
from project.secret_key import insecure_secret_key_reason

BASE_DIR = Path(__file__).resolve().parent.parent
TESTING = len(sys.argv) > 1 and sys.argv[1] == 'test'
# Tests run as a server with the --all flags file (core/test_runner.py; all-modules-behind-flags.md §5.4).
TEST_RUNNER = 'core.test_runner.Runner'

DEBUG = config('DEBUG', default=False, cast=bool)

_DEV_SECRET = 'django-insecure-local-development-only-key'
SECRET_KEY = config('SECRET_KEY', default='')
if not SECRET_KEY:
    if DEBUG or TESTING:
        SECRET_KEY = _DEV_SECRET
    else:
        raise ImproperlyConfigured('SECRET_KEY must be set when DEBUG=False.')
elif not DEBUG and not TESTING:
    # SEC-1: Django's W009 criteria, refused instead of only warned. The message never contains the key.
    _secret_key_problem = insecure_secret_key_reason(SECRET_KEY)
    if _secret_key_problem:
        raise ImproperlyConfigured(
            _secret_key_problem + ' Generate one with: python -c "from django.core.management.utils '
            'import get_random_secret_key; print(get_random_secret_key())"')

ALLOWED_HOSTS = config('ALLOWED_HOSTS', default='localhost,127.0.0.1', cast=Csv())

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    # Third-party
    'rest_framework',
    'rest_framework_simplejwt',
    'rest_framework_simplejwt.token_blacklist',
    'corsheaders',
    'django_filters',
    # Local
    'core',
    'interactive',
    'speaking',
    'vstream',
    'devices',
    'accounts',
    'students',
    'settings_app',
    'courses',
    'payments',
    'tracking',
    'dashboard_api',
    'notifications',
    'learning_report',
    # No models: never last here (accounts/apps.py applies roles on the LAST app's post_migrate, which an app
    # without models never sends).
    'observability',
    'media_access',
]

MIDDLEWARE = [
    # First: times the whole stack; aggregates only, never changes a response (observability/metrics.py).
    'observability.middleware.RequestMetricsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'corsheaders.middleware.CorsMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    # Service paused (core/suspension.py): does nothing unless is_suspended(); then staff read-only, others refused.
    'core.suspension.SuspensionMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'project.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'project.wsgi.application'

# Defaults keep local (non-Docker) development on SQLite.
# Docker injects DB_* env vars to switch the backend to PostgreSQL.
DATABASES = {
    'default': {
        'ENGINE': config('DB_ENGINE', default='django.db.backends.sqlite3'),
        'NAME': config('DB_NAME', default=str(BASE_DIR / 'db.sqlite3')),
        'USER': config('DB_USER', default=''),
        'PASSWORD': config('DB_PASSWORD', default=''),
        'HOST': config('DB_HOST', default=''),
        'PORT': config('DB_PORT', default=''),
        'CONN_MAX_AGE': config('DB_CONN_MAX_AGE', default=60, cast=int),
        # Kept-open connections are checked before reuse, so a restarted database or a dropped connection costs
        # one reconnect instead of a 500 (docs/GO_LIVE_CHECKLIST.md "Capacity").
        'CONN_HEALTH_CHECKS': config('DB_CONN_HEALTH_CHECKS', default=True, cast=bool),
    }
}
if 'postgresql' in DATABASES['default']['ENGINE']:
    # Give up on an unreachable database after a few seconds instead of hanging (health check, requests).
    DATABASES['default']['OPTIONS'] = {'connect_timeout': config('DB_CONNECT_TIMEOUT', default=5, cast=int)}

# ── Cache (used by login throttling / lockout) ──────────────────────────────
# A shared cache (Redis) is required in production so throttles are enforced
# across all gunicorn workers. LocMem is per-process and only suitable for dev.
REDIS_URL = config('REDIS_URL', default='')
if REDIS_URL and not TESTING:
    CACHES = {'default': {'BACKEND': 'django.core.cache.backends.redis.RedisCache', 'LOCATION': REDIS_URL}}
else:
    CACHES = {'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'}}

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator', 'OPTIONS': {'min_length': 8}},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

LANGUAGE_CODE = config('LANGUAGE_CODE', default='ar')
TIME_ZONE = config('TIME_ZONE', default='Africa/Cairo')
USE_I18N = True
USE_TZ = True

STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'

MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'
if TESTING:  # never write test uploads into the real media directory
    import tempfile
    MEDIA_ROOT = Path(tempfile.mkdtemp(prefix='ce-test-media-'))

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

AUTH_USER_MODEL = 'accounts.User'
AUTHENTICATION_BACKENDS = ['accounts.backends.PhoneBackend']

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'devices.authentication.DeviceJWTAuthentication',   # simplejwt's, plus the signed feature `device_limit`
    ],
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.IsAuthenticated',
    ],
    'DEFAULT_FILTER_BACKENDS': [
        'django_filters.rest_framework.DjangoFilterBackend',
        'rest_framework.filters.SearchFilter',
        'rest_framework.filters.OrderingFilter',
    ],
    'DEFAULT_PAGINATION_CLASS': 'project.pagination.StandardResultsSetPagination',
    'PAGE_SIZE': 20,
    'DEFAULT_THROTTLE_RATES': {
        # Scoped throttles — see accounts/throttling.py
        'login_ip': config('THROTTLE_LOGIN_IP', default='20/min'),
        # Failed logins only (accounts.throttling.LoginFailureGuard). Successes never count.
        'login_fail_phone_ip': config('THROTTLE_LOGIN_FAIL_PHONE_IP',
                                      default=config('THROTTLE_LOGIN_PHONE', default='10/hour')),
        'login_fail_phone': config('THROTTLE_LOGIN_FAIL_PHONE', default='50/hour'),
        'register': config('THROTTLE_REGISTER', default='10/hour'),
        'token_refresh': config('THROTTLE_TOKEN_REFRESH', default='60/min'),
        'password_change': config('THROTTLE_PASSWORD_CHANGE', default='10/hour'),
        # Staff resetting a student's password (dashboard_api StudentPasswordResetView): per staff member, per student.
        'student_password_reset_staff': config('THROTTLE_STUDENT_PASSWORD_RESET_STAFF', default='30/hour'),
        'student_password_reset_student': config('THROTTLE_STUDENT_PASSWORD_RESET_STUDENT', default='5/hour'),
        'tracking': config('THROTTLE_TRACKING', default='120/min'),
        'media_sign': config('THROTTLE_MEDIA', default='300/min'),
        # VStream webhook deliveries (signature-gated; the limit only caps a flood, VStream bursts are far below).
        'vstream_webhook': config('THROTTLE_VSTREAM_WEBHOOK', default='600/min'),
        # Player addresses per viewer: each one is a call to VStream, whose key allows 600 a minute for ALL viewers.
        'vstream_ticket': config('THROTTLE_VSTREAM_TICKET', default='20/min'),
        # In-video question answers per student (interactive.throttling.CheckpointAnswerThrottle).
        'checkpoint_answer': config('THROTTLE_CHECKPOINT_ANSWER', default='30/min'),
    },
}

SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(minutes=config('JWT_ACCESS_MINUTES', default=30, cast=int)),
    'REFRESH_TOKEN_LIFETIME': timedelta(days=config('JWT_REFRESH_DAYS', default=30, cast=int)),
    'ROTATE_REFRESH_TOKENS': True,
    'BLACKLIST_AFTER_ROTATION': True,
    'UPDATE_LAST_LOGIN': True,
    'AUTH_HEADER_TYPES': ('Bearer',),
    'USER_ID_FIELD': 'id',
    'USER_ID_CLAIM': 'user_id',
}

# ── Health endpoint (core/health.py) ────────────────────────────────────────
# Version shown in /api/health/ details. Release images bake it into /app/RELEASE_VERSION at build time
# (docker/backend/Dockerfile.prod, docs/RELEASES.md); that file wins, so an env value can never make an image
# report a version it is not. Without the file (local dev, tests): env APP_VERSION, else "unknown".
APP_VERSION = read_release_version(BASE_DIR / 'RELEASE_VERSION') or config('APP_VERSION', default='unknown')
# Optional: callers sending header X-Health-Token with this value get the detailed health response.
HEALTH_TOKEN = config('HEALTH_TOKEN', default='')
if HEALTH_TOKEN and len(HEALTH_TOKEN) < 32:
    raise ImproperlyConfigured('HEALTH_TOKEN must be at least 32 characters (or empty to disable).')

# ── Internal stats endpoint (observability/views.py) ────────────────────────
# GET /internal/stats/ for the server's reporting agent only: never proxied by the host Nginx, reached over the
# internal Docker network `internal_stats`, and only with header X-Internal-Stats-Secret equal to this value
# (constant-time compare). Empty (the default) = the endpoint is disabled (404).
INTERNAL_STATS_SECRET = config('INTERNAL_STATS_SECRET', default='')
if INTERNAL_STATS_SECRET and len(INTERNAL_STATS_SECRET) < 32:
    raise ImproperlyConfigured('INTERNAL_STATS_SECRET must be at least 32 characters (or empty to disable).')

# Backup sessions are not load (control-plane PHASES.md O2b, owner's decision 2026-12-07): sessions of this
# DEDICATED database role (the nightly pg_dump) are left out of idle_in_tx, long_queries and oldest_tx_s, but only
# while younger than BACKUP_EXCLUSION_MAX_S, so a hung dump becomes visible again. Empty, or the same role as the
# app's own database user = no exclusion at all (it would hide every app session); the stats then say so.
BACKUP_DB_ROLE = config('BACKUP_DB_ROLE', default='')
if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,62}|', BACKUP_DB_ROLE):
    raise ImproperlyConfigured('BACKUP_DB_ROLE must be a plain PostgreSQL role name (or empty).')
BACKUP_EXCLUSION_MAX_S = config('BACKUP_EXCLUSION_MAX_S', default=6 * 3600, cast=int)
if not 600 <= BACKUP_EXCLUSION_MAX_S <= 24 * 3600:
    raise ImproperlyConfigured('BACKUP_EXCLUSION_MAX_S must be between 600 and 86400 seconds.')

# ── CORS / CSRF ─────────────────────────────────────────────────────────────
CORS_ALLOWED_ORIGINS = config('CORS_ALLOWED_ORIGINS', default='', cast=Csv())
CORS_ALLOW_ALL_ORIGINS = DEBUG and not CORS_ALLOWED_ORIGINS
CSRF_TRUSTED_ORIGINS = config('CSRF_TRUSTED_ORIGINS', default='', cast=Csv())

# Refresh token in an httpOnly cookie (SEC-6, docs/design/refresh-token-cookie.md, accounts/refresh_cookie.py).
# Off (the default): nothing changes and none of the cookie-mode settings exist. On: apps that send X-Auth-App get
# their refresh token in a cookie on the API host instead of the body. Each app is accepted only from its own web
# origin(s) (AUTH_COOKIE_STUDENT_ORIGINS / AUTH_COOKIE_STAFF_ORIGINS, each in CORS_ALLOWED_ORIGINS, https unless
# DEBUG); credentials are allowed on /api/auth/ only (accounts/middleware.py). project/auth_cookie.py refuses an
# unsafe configuration at startup.
AUTH_REFRESH_COOKIE = config('AUTH_REFRESH_COOKIE', default=False, cast=bool)
if AUTH_REFRESH_COOKIE:
    from project.auth_cookie import cookie_mode_settings
    globals().update(cookie_mode_settings(
        debug=DEBUG, cors_allowed_origins=CORS_ALLOWED_ORIGINS, middleware=MIDDLEWARE, app_origins={
            'student': config('AUTH_COOKIE_STUDENT_ORIGINS', default='', cast=Csv()),
            'staff': config('AUTH_COOKIE_STAFF_ORIGINS', default='', cast=Csv()),
        }))

# ── HTTPS hardening (production behind a TLS-terminating proxy) ─────────────
if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
    # The test client speaks plain HTTP; production keeps the redirect.
    SECURE_SSL_REDIRECT = config('SECURE_SSL_REDIRECT', default=not TESTING, cast=bool)
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    # HSTS (docs/SERVER_CONTRACT.md §5.1): off by default (0). Rollout per server: 3600 once HTTPS is verified,
    # then 31536000 a week later. Preload is never enabled: it is not reversible on our side.
    SECURE_HSTS_SECONDS = config('SECURE_HSTS_SECONDS', default=0, cast=int)
    if SECURE_HSTS_SECONDS < 0:
        raise ImproperlyConfigured('SECURE_HSTS_SECONDS must be 0 (off) or a positive number of seconds.')
    SECURE_HSTS_INCLUDE_SUBDOMAINS = config('SECURE_HSTS_INCLUDE_SUBDOMAINS', default=False, cast=bool)
    SECURE_HSTS_PRELOAD = False  # deliberately not read from the environment
    # check --deploy would warn (W021) that preload is off once HSTS is on; it is off on purpose.
    SILENCED_SYSTEM_CHECKS = ['security.W021']
    SECURE_CONTENT_TYPE_NOSNIFF = True
    SECURE_REFERRER_POLICY = 'same-origin'
    X_FRAME_OPTIONS = 'DENY'

# Number of trusted reverse proxies in front of Django (host Nginx = 1).
NUM_PROXIES = config('NUM_PROXIES', default=0 if DEBUG else 1, cast=int)
REST_FRAMEWORK['NUM_PROXIES'] = NUM_PROXIES

# ── Exams ───────────────────────────────────────────────────────────────────
# Seconds after an assessment's time limit before a submission is marked late (courses.grading, SEC-3).
EXAM_SUBMIT_GRACE_SECONDS = config('EXAM_SUBMIT_GRACE_SECONDS', default=60, cast=int)

# AI Speaking Reviewer service (speaking/client.py, docs/AI_SPEAKING_LMS.md). Used only while the signed feature
# `ai_speaking` is on. Empty URL or key = not configured: the speaking endpoints answer 503, nothing else changes.
AI_SPEAKING = {
    'URL': config('AISR_URL', default=''),
    'API_KEY': config('AISR_API_KEY', default=''),
    'TIMEOUT': config('AISR_TIMEOUT', default=8, cast=int),
    # "You paused here / you did not" (speaking/pauses.py): off on a server until real recordings have confirmed the
    # service's limits. On with DEBUG, so a local demo shows it.
    'SHOW_PAUSES': config('SPEAKING_SHOW_PAUSES', default=DEBUG, cast=bool),
}

# LOCAL DEMO ONLY (docs/LOCAL_DEMO_DATA.md): serve canned reviewer data (minutes, packs, extra-minute requests, a tone as the
# audio) instead of calling the service. Off unless SPEAKING_DEMO=1; also needs DEBUG and is never used on a deployed stack
# (speaking/client.py demo_mode). Only the signed feature `ai_speaking` makes any speaking endpoint answer at all.
SPEAKING_DEMO = config('SPEAKING_DEMO', default=False, cast=bool)

# VStream video hosting (vstream/client.py, docs/VSTREAM_VIDEO.md). Used only while the signed feature `vstream_video` is
# on. One library per client; every value is EMPTY by default and comes from this server's .env (never from git).
# Any empty required value = not configured: get_client() returns None and the endpoints answer 503.
VSTREAM = {
    'API_KEY': config('VSTREAM_API_KEY', default=''),
    'LIBRARY_UUID': config('VSTREAM_LIBRARY_UUID', default=''),
    'SIGNING_KEY_ID': config('VSTREAM_SIGNING_KEY_ID', default=''),
    'SIGNING_SECRET': config('VSTREAM_SIGNING_SECRET', default=''),
    'WEBHOOK_SECRET': config('VSTREAM_WEBHOOK_SECRET', default=''),
    'API_BASE': config('VSTREAM_API_BASE', default=''),
    # Student playback: the student web host a playback token is tied to. A comma list of host[:port] when the site
    # answers on more than one name: the page's Origin picks its entry, else the first is used.
    'ALLOWED_DOMAIN': config('VSTREAM_ALLOWED_DOMAIN', default=''),
    # Studio preview: the dashboard's host, with its port when that is not 80/443 (their player only lets the token's
    # site frame it). The same comma list as above. Empty = the preview answers 503.
    'STAFF_DOMAIN': config('VSTREAM_STAFF_DOMAIN', default=''),
    # Storage warning in the studio (design: quota is not in the VStream panel yet): both OFF (0) by default. With a quota in
    # bytes and a percentage (e.g. 80) the upload status route reports `storage_warning` once the latest usage snapshot
    # reaches it. A warning only: it never blocks an upload.
    'STORAGE_QUOTA_BYTES': config('VSTREAM_STORAGE_QUOTA_BYTES', default=0, cast=int),
    'STORAGE_WARN_PERCENT': config('VSTREAM_STORAGE_WARN_PERCENT', default=0, cast=int),
}
# LOCAL DEMO ONLY: 'demo' serves a fake VStream with no network. Honoured only with DEBUG on and no DEPLOY_CLIENT_SLUG
# (vstream.client.demo_mode); empty (default) = off.
VSTREAM_MODE = config('VSTREAM_MODE', default='')
if DEBUG and VSTREAM_MODE == 'demo':
    # the demo's stub TUS endpoint is called cross-origin by the dashboard dev server: let its preflight carry the TUS headers
    from corsheaders.defaults import default_headers
    CORS_ALLOW_HEADERS = (*default_headers, 'tus-resumable', 'upload-offset', 'upload-length')
    CORS_EXPOSE_HEADERS = ['Upload-Offset', 'Upload-Length', 'Tus-Resumable']

# ── Uploads ─────────────────────────────────────────────────────────────────
DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024
UPLOAD_LIMITS_MB = {
    'image': config('UPLOAD_MAX_IMAGE_MB', default=8, cast=int),
    'document': config('UPLOAD_MAX_DOCUMENT_MB', default=50, cast=int),
    'video': config('UPLOAD_MAX_VIDEO_MB', default=2048, cast=int),
}

# ── Media storage (local filesystem or S3-compatible private bucket) ────────
# See docs/MEDIA_STORAGE_ARCHITECTURE.md
MEDIA_BACKEND = config('MEDIA_BACKEND', default='local')  # 'local' | 's3'
# An empty value (`MEDIA_SIGNED_URL_TTL=` left blank in the env file) means the default, not a startup crash.
MEDIA_SIGNED_URL_TTL = int(config('MEDIA_SIGNED_URL_TTL', default='').strip() or 900)          # documents/images
MEDIA_VIDEO_SIGNED_URL_TTL = int(config('MEDIA_VIDEO_SIGNED_URL_TTL', default='').strip() or 3600)  # video playback (players renew it)
# Bounds for both lifetimes (PR 174 review). The lecture players renew video URLs every 50 minutes
# (frontend sourceRenewal.ts), so playback never needs more than about an hour; 24 h is a generous ceiling that
# still caps how long a leaked URL works. The verifiers (media_access/signing.py, courses/hls.py) also refuse a
# URL whose expiry lies further ahead than now + MEDIA_SIGNED_URL_TTL_MAX, in case one was minted under a bad value.
MEDIA_SIGNED_URL_TTL_MIN = 60
MEDIA_SIGNED_URL_TTL_MAX = 24 * 3600
for _name, _ttl in (('MEDIA_SIGNED_URL_TTL', MEDIA_SIGNED_URL_TTL),
                    ('MEDIA_VIDEO_SIGNED_URL_TTL', MEDIA_VIDEO_SIGNED_URL_TTL)):
    if not MEDIA_SIGNED_URL_TTL_MIN <= _ttl <= MEDIA_SIGNED_URL_TTL_MAX:
        raise ImproperlyConfigured(f'{_name} must be between {MEDIA_SIGNED_URL_TTL_MIN} and '
                                   f'{MEDIA_SIGNED_URL_TTL_MAX} seconds (got {_ttl}).')
del _name, _ttl
# Local backend: in production Nginx serves files through an `internal` location.
MEDIA_USE_X_ACCEL = config('MEDIA_USE_X_ACCEL', default=not DEBUG, cast=bool)
MEDIA_X_ACCEL_PREFIX = config('MEDIA_X_ACCEL_PREFIX', default='/protected-media/')

if MEDIA_BACKEND == 's3':
    AWS_STORAGE_BUCKET_NAME = config('AWS_PRIVATE_BUCKET')
    AWS_PUBLIC_BUCKET_NAME = config('AWS_PUBLIC_BUCKET', default='')
    AWS_S3_REGION_NAME = config('AWS_S3_REGION_NAME', default='eu-central-1')
    AWS_S3_SIGNATURE_VERSION = 's3v4'
    AWS_DEFAULT_ACL = None
    AWS_QUERYSTRING_AUTH = True
    AWS_QUERYSTRING_EXPIRE = MEDIA_SIGNED_URL_TTL
    AWS_S3_FILE_OVERWRITE = False
    # Credentials: prefer an IAM instance/task role. Keys are read only if provided.
    AWS_ACCESS_KEY_ID = config('AWS_ACCESS_KEY_ID', default=None)
    AWS_SECRET_ACCESS_KEY = config('AWS_SECRET_ACCESS_KEY', default=None)
    # Optional CloudFront signed URLs for the private distribution.
    AWS_CLOUDFRONT_DOMAIN = config('AWS_CLOUDFRONT_DOMAIN', default='')
    AWS_CLOUDFRONT_KEY_ID = config('AWS_CLOUDFRONT_KEY_ID', default='')
    AWS_CLOUDFRONT_KEY = config('AWS_CLOUDFRONT_KEY', default='').replace('\\n', '\n').encode() or None
    STORAGES = {
        'default': {'BACKEND': 'media_access.storage.PrivateS3Storage'},
        'public': {'BACKEND': 'media_access.storage.PublicS3Storage'},
        'staticfiles': {'BACKEND': 'django.contrib.staticfiles.storage.StaticFilesStorage'},
    }
else:
    STORAGES = {
        'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
        'public': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
        'staticfiles': {'BACKEND': 'django.contrib.staticfiles.storage.StaticFilesStorage'},
    }

# ── Background tasks (Celery) ───────────────────────────────────────────────
# Without a broker (local dev / tests) tasks run eagerly in-process.
CELERY_BROKER_URL = config('CELERY_BROKER_URL', default=REDIS_URL)
CELERY_TASK_ALWAYS_EAGER = not CELERY_BROKER_URL or TESTING
CELERY_TASK_EAGER_PROPAGATES = False
CELERY_TIMEZONE = TIME_ZONE

# ── Runtime client config: feature flags + non-secret settings (docs/FEATURE_FLAGS.md) ──
# One JSON file per server (CLIENT_CONFIG_PATH), validated against backend/core/flags.py at startup:
# an unknown flag or setting is a startup error. Unset path = registry defaults (local dev, tests).
from core.client_config import ClientConfigError, LEGACY_FLAG_ENV, legacy_env_keys, load as _load_client_config  # noqa: E402

CLIENT_CONFIG_PATH = config('CLIENT_CONFIG_PATH', default='')
_legacy = legacy_env_keys(lambda k: config(k, default=None))
if _legacy:
    raise ImproperlyConfigured(
        'Feature switches moved to the runtime config file (CLIENT_CONFIG_PATH, docs/FEATURE_FLAGS.md). '
        'Remove these env keys and set the flags in that file instead: '
        + ', '.join(f'{k} → flags.{LEGACY_FLAG_ENV[k]}' for k in _legacy))
try:
    FLAGS, _file_settings = _load_client_config(CLIENT_CONFIG_PATH)
except ClientConfigError as exc:
    raise ImproperlyConfigured(f'Invalid runtime client config: {exc}') from exc
_payment = _file_settings.get('payment', {})


def _setting(file_key, env_key, default=''):
    """The config file wins; the old CLIENT_* / PAYMENT_* env keys stay as a fallback (removed in a later release)."""
    return _file_settings[file_key] if file_key in _file_settings else config(env_key, default=default)


# ── White-label / client configuration (non-secret) ─────────────────────────
# One source for the client slug: docker-compose.prod.yml passes the compose .env CLIENT_SLUG (the one that picks
# this client's frontend/dashboard images) as DEPLOY_CLIENT_SLUG. CLIENT_SLUG in backend/.env.prod is then
# optional, and when present it must be the same value: a stack that serves one client's images while the
# backend calls itself another client refuses to start. Without compose (local dev), CLIENT_SLUG is used.
_deploy_client_slug = config('DEPLOY_CLIENT_SLUG', default='')
_backend_client_slug = config('CLIENT_SLUG', default='')
if _deploy_client_slug and _backend_client_slug and _backend_client_slug != _deploy_client_slug:
    raise ImproperlyConfigured(
        f"CLIENT_SLUG mismatch: backend env says '{_backend_client_slug}', compose .env says "
        f"'{_deploy_client_slug}'. Remove CLIENT_SLUG from backend/.env.prod or make it equal."
    )
_client_slug = _deploy_client_slug or _backend_client_slug
if not _client_slug:
    if DEBUG or TESTING:
        _client_slug = 'captain-english'  # local development and tests only
    else:
        raise ImproperlyConfigured(
            'No client slug: set CLIENT_SLUG in the compose .env (docker-compose.prod.yml passes it as '
            'DEPLOY_CLIENT_SLUG), or CLIENT_SLUG in the backend env when running without compose.'
        )
CLIENT = {
    'SLUG': _client_slug,
    'BRAND_NAME': _setting('brand_name', 'CLIENT_BRAND_NAME', 'Awaad English'),
    'LEGAL_NAME': _setting('legal_name', 'CLIENT_LEGAL_NAME', 'كابتن إنجلش'),
    'CURRENCY': _setting('currency', 'CLIENT_CURRENCY', 'EGP'),
    'PHONE_COUNTRY': _setting('phone_country', 'CLIENT_PHONE_COUNTRY', 'EG'),
    'SUPPORT_EMAIL': _setting('support_email', 'CLIENT_SUPPORT_EMAIL'),
    # Where students send manual payments (shown on unpaid orders next to the proof upload).
    'PAYMENT': {
        'INSTAPAY': _payment.get('instapay', config('PAYMENT_INSTAPAY', default='')),
        'WALLET': _payment.get('wallet', config('PAYMENT_WALLET', default='')),
        'INSTRUCTIONS': _payment.get('instructions', config('PAYMENT_INSTRUCTIONS', default='')),
    },
    'DEFAULT_FROM_EMAIL': _setting('default_from_email', 'DEFAULT_FROM_EMAIL'),
    'CONTACT': _file_settings.get('contact', {}),   # {} = the site shows what was built into it
}

# ── Features switched on by the control plane (docs/FEATURE_ENTITLEMENTS.md) ──
# A signed flags file (Ed25519) names the catalog features (backend/core/features.py) ON for this client. Only the
# PUBLIC key is configured here; the private key stays with the control plane. Both unset (local dev, tests, a
# server not yet managed by the control plane) = every feature OFF. A bad file never stops startup: it is read at
# runtime and fails closed (core/feature_entitlements.py).
FEATURES_FILE_PATH = config('FEATURES_FILE_PATH', default='')
FEATURES_PUBLIC_KEY = config('FEATURES_PUBLIC_KEY', default='')

# ── Logging ─────────────────────────────────────────────────────────────────
LOG_LEVEL = config('LOG_LEVEL', default='INFO')
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'plain': {'format': '%(asctime)s %(levelname)s %(name)s %(message)s'},
    },
    'handlers': {
        'console': {'class': 'logging.StreamHandler', 'formatter': 'plain'},
    },
    'root': {'handlers': ['console'], 'level': LOG_LEVEL},
    'loggers': {
        'django.request': {'handlers': ['console'], 'level': 'WARNING', 'propagate': False},
        'security': {'handlers': ['console'], 'level': 'INFO', 'propagate': False},
    },
}

# ── Error tracking (Sentry, core/error_tracking.py) ─────────────────────────
# Off unless SENTRY_DSN is set. No personal data is sent (no user, IP, cookies, headers, bodies, query strings).
# Every error is reported; SENTRY_TRACES_SAMPLE_RATE (0-1, default 0: no tracing) of requests are traced.
# The test runner never reports.
SENTRY_DSN = config('SENTRY_DSN', default='')
SENTRY_TRACES_SAMPLE_RATE = parse_rate('SENTRY_TRACES_SAMPLE_RATE', config('SENTRY_TRACES_SAMPLE_RATE', default='0'))
SENTRY_ENABLED = init_error_tracking(
    '' if TESTING else SENTRY_DSN,
    environment=config('SENTRY_ENVIRONMENT', default=CLIENT['SLUG']),
    release=APP_VERSION,
    traces_sample_rate=SENTRY_TRACES_SAMPLE_RATE,
)
