"""Storage settings per MEDIA_BACKEND (local | s3 | r2), built from env NAMES only (docs/MEDIA_STORAGE_ARCHITECTURE.md).

project/settings.py calls `media_storage_settings()` and copies the result into its namespace. Kept here, as a pure
function of a `config(key, default=...)` callable, so the selection can be tested without reloading settings.

  local (default)  files on the server disk; nothing below is read.
  s3               AWS S3 (unchanged): AWS_PRIVATE_BUCKET, AWS_PUBLIC_BUCKET, AWS_S3_REGION_NAME, AWS_*.
  r2               Cloudflare R2 through its S3 API: R2_ACCOUNT_ID (or R2_ENDPOINT_URL), R2_PRIVATE_BUCKET,
                   R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY; optional R2_PUBLIC_BUCKET + R2_PUBLIC_DOMAIN and
                   R2_ADDRESSING_STYLE (path | virtual, default path).

R2 specifics handled here: region `auto`, SigV4 (s3v4), explicit addressing style, no object ACLs (public files need
a public bucket behind a custom or r2.dev domain, private files are presigned), presigned URLs live at most 7 days,
and botocore's optional request checksums are sent only when an operation requires them.
"""
from django.core.exceptions import ImproperlyConfigured

BACKENDS = ('local', 's3', 'r2')
REMOTE_BACKENDS = ('s3', 'r2')
# SigV4 presigned URLs are valid for at most 7 days (AWS and R2 alike).
PRESIGN_MAX_TTL = 7 * 24 * 3600
R2_ADDRESSING_STYLES = ('path', 'virtual')

_LOCAL_STORAGES = {
    'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
    'public': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
    'staticfiles': {'BACKEND': 'django.contrib.staticfiles.storage.StaticFilesStorage'},
}
_REMOTE_STORAGES = {
    'default': {'BACKEND': 'media_access.storage.PrivateS3Storage'},
    'public': {'BACKEND': 'media_access.storage.PublicS3Storage'},
    'staticfiles': {'BACKEND': 'django.contrib.staticfiles.storage.StaticFilesStorage'},
}


def _host(value, name):
    """A bare host name: 'https://media.example.com/' -> 'media.example.com'. Paths are refused."""
    host = value.strip()
    for scheme in ('https://', 'http://'):
        if host.lower().startswith(scheme):
            host = host[len(scheme):]
    host = host.rstrip('/')
    if '/' in host or ' ' in host:
        raise ImproperlyConfigured(f'{name} must be a host name (e.g. media.example.com), without a path.')
    return host


def media_storage_settings(backend, config, *, signed_ttl, video_ttl):
    """Settings for MEDIA_BACKEND=`backend`; `config` is decouple's config (or a test double)."""
    if backend not in BACKENDS:
        raise ImproperlyConfigured(f'MEDIA_BACKEND must be one of {", ".join(BACKENDS)} (got {backend!r}).')
    if backend == 'local':
        return {'STORAGES': _LOCAL_STORAGES}
    if backend == 's3':
        return _s3(config, signed_ttl=signed_ttl)
    return _r2(config, signed_ttl=signed_ttl, video_ttl=video_ttl)


def _s3(config, *, signed_ttl):
    return {
        'AWS_STORAGE_BUCKET_NAME': config('AWS_PRIVATE_BUCKET'),
        'AWS_PUBLIC_BUCKET_NAME': config('AWS_PUBLIC_BUCKET', default=''),
        'AWS_PUBLIC_CUSTOM_DOMAIN': '',
        'AWS_S3_REGION_NAME': config('AWS_S3_REGION_NAME', default='eu-central-1'),
        'AWS_S3_SIGNATURE_VERSION': 's3v4',
        'AWS_DEFAULT_ACL': None,
        'AWS_QUERYSTRING_AUTH': True,
        'AWS_QUERYSTRING_EXPIRE': signed_ttl,
        'AWS_S3_FILE_OVERWRITE': False,
        # Credentials: prefer an IAM instance/task role. Keys are read only if provided.
        'AWS_ACCESS_KEY_ID': config('AWS_ACCESS_KEY_ID', default=None),
        'AWS_SECRET_ACCESS_KEY': config('AWS_SECRET_ACCESS_KEY', default=None),
        # Optional CloudFront signed URLs for the private distribution.
        'AWS_CLOUDFRONT_DOMAIN': config('AWS_CLOUDFRONT_DOMAIN', default=''),
        'AWS_CLOUDFRONT_KEY_ID': config('AWS_CLOUDFRONT_KEY_ID', default=''),
        'AWS_CLOUDFRONT_KEY': config('AWS_CLOUDFRONT_KEY', default='').replace('\\n', '\n').encode() or None,
        'STORAGES': _REMOTE_STORAGES,
    }


def _r2(config, *, signed_ttl, video_ttl):
    from botocore.config import Config

    env = {k: (config(k, default='') or '').strip() for k in (
        'R2_ACCOUNT_ID', 'R2_ENDPOINT_URL', 'R2_PRIVATE_BUCKET', 'R2_PUBLIC_BUCKET', 'R2_PUBLIC_DOMAIN',
        'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ADDRESSING_STYLE')}
    missing = [k for k in ('R2_PRIVATE_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY') if not env[k]]
    if not (env['R2_ACCOUNT_ID'] or env['R2_ENDPOINT_URL']):
        missing.insert(0, 'R2_ACCOUNT_ID (or R2_ENDPOINT_URL)')
    if missing:
        raise ImproperlyConfigured('MEDIA_BACKEND=r2 needs ' + ', '.join(missing) + ' (docs/MEDIA_STORAGE_ARCHITECTURE.md §6).')

    endpoint = (env['R2_ENDPOINT_URL'] or f'https://{env["R2_ACCOUNT_ID"]}.r2.cloudflarestorage.com').rstrip('/')
    if not endpoint.startswith('https://'):
        raise ImproperlyConfigured('R2_ENDPOINT_URL must be an https:// URL (https://<account>.r2.cloudflarestorage.com).')
    style = env['R2_ADDRESSING_STYLE'] or 'path'
    if style not in R2_ADDRESSING_STYLES:
        raise ImproperlyConfigured(f'R2_ADDRESSING_STYLE must be path or virtual (got {style!r}).')
    for name, ttl in (('MEDIA_SIGNED_URL_TTL', signed_ttl), ('MEDIA_VIDEO_SIGNED_URL_TTL', video_ttl)):
        if not 0 < ttl <= PRESIGN_MAX_TTL:
            raise ImproperlyConfigured(f'{name} must be 1..{PRESIGN_MAX_TTL} seconds with R2 (presigned URLs '
                                       'live at most 7 days).')
    public_domain = _host(env['R2_PUBLIC_DOMAIN'], 'R2_PUBLIC_DOMAIN') if env['R2_PUBLIC_DOMAIN'] else ''
    if env['R2_PUBLIC_BUCKET'] and not public_domain:
        # R2 ignores object ACLs and its S3 endpoint never serves anonymous reads: a public bucket is only
        # reachable through its custom (or r2.dev) domain.
        raise ImproperlyConfigured('R2_PUBLIC_BUCKET needs R2_PUBLIC_DOMAIN (the bucket\'s custom or r2.dev domain).')
    if public_domain and not env['R2_PUBLIC_BUCKET']:
        raise ImproperlyConfigured('R2_PUBLIC_DOMAIN is set without R2_PUBLIC_BUCKET.')

    return {
        'AWS_STORAGE_BUCKET_NAME': env['R2_PRIVATE_BUCKET'],
        'AWS_PUBLIC_BUCKET_NAME': env['R2_PUBLIC_BUCKET'],
        'AWS_PUBLIC_CUSTOM_DOMAIN': public_domain,
        'AWS_S3_ENDPOINT_URL': endpoint,
        'AWS_S3_REGION_NAME': 'auto',
        'AWS_S3_SIGNATURE_VERSION': 's3v4',
        'AWS_S3_ADDRESSING_STYLE': style,
        # A client config replaces django-storages' own (signature + addressing), so both are repeated here.
        # Checksums only when required: newer botocore adds optional CRC trailers that S3-compatible stores
        # may not accept on every operation.
        'AWS_S3_CLIENT_CONFIG': Config(signature_version='s3v4', s3={'addressing_style': style},
                                       request_checksum_calculation='when_required',
                                       response_checksum_validation='when_required'),
        'AWS_DEFAULT_ACL': None,          # R2 has no object ACLs
        'AWS_QUERYSTRING_AUTH': True,
        'AWS_QUERYSTRING_EXPIRE': signed_ttl,
        'AWS_S3_FILE_OVERWRITE': False,
        'AWS_ACCESS_KEY_ID': env['R2_ACCESS_KEY_ID'],
        'AWS_SECRET_ACCESS_KEY': env['R2_SECRET_ACCESS_KEY'],
        # R2 custom domains cannot serve presigned URLs: no CloudFront-style signer for the private bucket.
        'AWS_CLOUDFRONT_DOMAIN': '',
        'AWS_CLOUDFRONT_KEY_ID': '',
        'AWS_CLOUDFRONT_KEY': None,
        'STORAGES': _REMOTE_STORAGES,
    }
