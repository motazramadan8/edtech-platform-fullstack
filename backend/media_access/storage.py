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
except ImportError:  # pragma: no cover - only needed when MEDIA_BACKEND=s3
    S3Storage = object


class PrivateS3Storage(S3Storage):
    default_acl = None
    querystring_auth = True
    file_overwrite = False

    def __init__(self, **kwargs):
        cf_domain = getattr(settings, 'AWS_CLOUDFRONT_DOMAIN', '')
        if cf_domain and getattr(settings, 'AWS_CLOUDFRONT_KEY_ID', ''):
            kwargs.setdefault('custom_domain', cf_domain)  # CloudFront signed URLs
        super().__init__(**kwargs)


class PublicS3Storage(S3Storage):
    default_acl = None
    file_overwrite = False

    def __init__(self, **kwargs):
        bucket = getattr(settings, 'AWS_PUBLIC_BUCKET_NAME', '')
        if bucket:
            kwargs.setdefault('bucket_name', bucket)
            kwargs.setdefault('querystring_auth', False)
        else:
            # No public bucket configured: keep public assets private and sign them for 7 days.
            kwargs.setdefault('querystring_auth', True)
            kwargs.setdefault('querystring_expire', 7 * 24 * 3600)
        super().__init__(**kwargs)


# Path prefixes stored on the PUBLIC storage. Only these are served without a
# signed token (Nginx `location ~ ^/media/(…)` and the DEBUG dev server).
PUBLIC_PREFIXES = (
    'courses/thumbnails/',
    'courses/modules/',
    'courses/lecture_thumbnails/',
    'branding/',
)
