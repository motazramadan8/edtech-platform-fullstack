"""Storage backends.

* `default` storage  → PRIVATE (student documents, paid lectures/documents, question images).
* `public` storage   → PUBLIC  (course thumbnails, module images, lecture thumbnails).

Private files are never exposed by permanent URL; see media_access.signing.
"""
from django.conf import settings
from django.core.files.storage import storages


def public_storage():
    return storages['public']


try:
    from storages.backends.s3 import S3Storage
except ImportError:  # pragma: no cover - only needed when MEDIA_BACKEND=s3 or r2
    S3Storage = object

# Cache-Control written on every uploaded object (S3 and R2 keep it as object metadata and send it on GET).
PRIVATE_CACHE_CONTROL = 'private, max-age=3600'
PUBLIC_CACHE_CONTROL = 'public, max-age=86400'


class _ObjectParameters:
    """Content-Type from our own table (platform mime tables disagree on .ts / .m3u8) and Cache-Control on upload."""
    cache_control = PRIVATE_CACHE_CONTROL

    def get_object_parameters(self, name):
        from media_access.signing import guess_type
        params = super().get_object_parameters(name)
        params.setdefault('ContentType', guess_type(name))
        params.setdefault('CacheControl', self.cache_control)
        return params


class PrivateS3Storage(_ObjectParameters, S3Storage):
    default_acl = None
    querystring_auth = True
    file_overwrite = False

    def __init__(self, **kwargs):
        cf_domain = getattr(settings, 'AWS_CLOUDFRONT_DOMAIN', '')
        if cf_domain and getattr(settings, 'AWS_CLOUDFRONT_KEY_ID', ''):
            kwargs.setdefault('custom_domain', cf_domain)  # CloudFront signed URLs
        super().__init__(**kwargs)


class PublicS3Storage(_ObjectParameters, S3Storage):
    default_acl = None
    file_overwrite = False

    def __init__(self, **kwargs):
        from media_access.storage_settings import PRESIGN_MAX_TTL
        bucket = getattr(settings, 'AWS_PUBLIC_BUCKET_NAME', '')
        if bucket:
            kwargs.setdefault('bucket_name', bucket)
            kwargs.setdefault('querystring_auth', False)
            # R2: the public bucket is served by its custom / r2.dev domain (object ACLs do not exist there).
            domain = getattr(settings, 'AWS_PUBLIC_CUSTOM_DOMAIN', '')
            if domain:
                kwargs.setdefault('custom_domain', domain)
            self.cache_control = PUBLIC_CACHE_CONTROL
        else:
            # No public bucket configured: keep public assets private and sign them for 7 days (the SigV4 maximum).
            kwargs.setdefault('querystring_auth', True)
            kwargs.setdefault('querystring_expire', PRESIGN_MAX_TTL)
        super().__init__(**kwargs)


# Path prefixes stored on the PUBLIC storage. Only these are served without a
# signed token (Nginx `location ~ ^/media/(…)` and the DEBUG dev server).
PUBLIC_PREFIXES = (
    'courses/thumbnails/',
    'courses/modules/',
    'courses/lecture_thumbnails/',
    'branding/',
)
