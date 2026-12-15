"""Short-lived access URLs for private files.

Authorization happens BEFORE a URL is issued (in the view/serializer that
decides the requester may see the file). The URL itself is a time-limited
capability:
  * MEDIA_BACKEND=s3   → S3 pre-signed URL (or CloudFront signed URL)
  * MEDIA_BACKEND=local → /api/media/f/<signed token>/ served by Django, which
    hands the transfer to Nginx (X-Accel-Redirect) in production.
"""
import mimetypes
import posixpath
import time

from django.conf import settings
from django.core import signing

SALT = 'media_access.signed-file'


def _clean_name(name):
    name = posixpath.normpath(str(name)).lstrip('/')
    if name.startswith('..') or '/../' in f'/{name}/':
        raise ValueError('invalid path')
    return name


def signed_url(field_file, request=None, *, ttl=None, download=False):
    """Return a short-lived URL for a FieldFile, or None when empty."""
    if not field_file:
        return None
    return signed_name_url(field_file.name, field_file.storage, request, ttl=ttl, download=download)


def signed_name_url(name, storage, request=None, *, ttl=None, download=False):
    """Short-lived URL for a private file addressed by its storage name (e.g. an HLS segment)."""
    ttl = ttl or settings.MEDIA_SIGNED_URL_TTL
    name = _clean_name(name)
    if settings.MEDIA_BACKEND == 's3':
        params = {}
        if download:
            params['ResponseContentDisposition'] = f'attachment; filename="{posixpath.basename(name)}"'
        return storage.url(name, parameters=params or None, expire=ttl)
    token = signing.dumps({'n': name, 'e': int(time.time()) + ttl, 'd': int(download)}, salt=SALT, compress=True)
    path = f'/api/media/f/{token}/'
    return request.build_absolute_uri(path) if request is not None else path


def video_url(field_file, request=None):
    return signed_url(field_file, request, ttl=settings.MEDIA_VIDEO_SIGNED_URL_TTL)


def public_url(field_file, request=None):
    """URL for PUBLIC assets (thumbnails/images). Never use for private files."""
    if not field_file:
        return None
    url = field_file.url
    if request is not None and url.startswith('/'):
        return request.build_absolute_uri(url)
    return url


def check_expiry(expires_at):
    """Refuse an expired grant, and one that expires further ahead than the hard cap allows (minted under a
    misconfigured TTL)."""
    now = time.time()
    if expires_at < now:
        raise signing.BadSignature('expired')
    if expires_at > now + settings.MEDIA_SIGNED_URL_TTL_MAX:
        raise signing.BadSignature('expiry beyond the maximum lifetime')


def load_token(token):
    data = signing.loads(token, salt=SALT)
    check_expiry(int(data.get('e', 0)))
    return _clean_name(data['n']), bool(data.get('d'))


# Platform mime tables disagree on these (".ts" is sometimes TypeScript / Qt Linguist).
_FIXED_TYPES = {'.ts': 'video/mp2t', '.m3u8': 'application/vnd.apple.mpegurl', '.mp4': 'video/mp4'}


def guess_type(name):
    fixed = _FIXED_TYPES.get(posixpath.splitext(name)[1].lower())
    return fixed or mimetypes.guess_type(name)[0] or 'application/octet-stream'
