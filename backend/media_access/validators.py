"""Upload validation: size limits, extension allow-lists and content sniffing.

Content sniffing checks the file's leading bytes, not only the client-supplied
name/Content-Type. Returns the detected content type.
"""
import os

from django.conf import settings
from rest_framework.exceptions import ValidationError

IMAGE_FORMATS = {'JPEG': 'image/jpeg', 'PNG': 'image/png', 'WEBP': 'image/webp', 'GIF': 'image/gif'}
DOCUMENT_TYPES = {
    '.pdf': 'application/pdf',
    '.doc': 'application/msword', '.xls': 'application/vnd.ms-excel', '.ppt': 'application/vnd.ms-powerpoint',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
}
VIDEO_TYPES = {'.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm'}


def _limit(kind):
    return settings.UPLOAD_LIMITS_MB[kind] * 1024 * 1024


def _head(f, n=16):
    pos = f.tell() if hasattr(f, 'tell') else 0
    f.seek(0)
    data = f.read(n)
    f.seek(pos)
    return data


def _check_size(f, kind):
    if f.size > _limit(kind):
        raise ValidationError(f'حجم الملف يتجاوز الحد المسموح ({settings.UPLOAD_LIMITS_MB[kind]} ميجابايت).')


def validate_image_upload(f):
    _check_size(f, 'image')
    try:
        from PIL import Image
        pos = f.tell()
        f.seek(0)
        # Only the formats we accept reach a decoder: crafted TIFF/FPX/PSD/... files are refused before any
        # format-specific parsing (most Pillow CVEs live in decoders we never need).
        img = Image.open(f, formats=list(IMAGE_FORMATS))
        fmt = img.format
        img.verify()
        f.seek(pos)
    except Exception:
        raise ValidationError('الملف ليس صورة صالحة.')
    if fmt not in IMAGE_FORMATS:
        raise ValidationError('صيغة الصورة غير مدعومة (JPEG, PNG, WEBP, GIF فقط).')
    return IMAGE_FORMATS[fmt]


def _sniff_document(ext, head):
    if ext == '.pdf':
        return head.startswith(b'%PDF')
    if ext in ('.docx', '.xlsx', '.pptx'):
        return head.startswith(b'PK\x03\x04')
    if ext in ('.doc', '.xls', '.ppt'):
        return head.startswith(bytes.fromhex('D0CF11E0A1B11AE1'))
    if ext in ('.jpg', '.jpeg'):
        return head.startswith(b'\xff\xd8\xff')
    if ext == '.png':
        return head.startswith(b'\x89PNG')
    if ext == '.webp':
        return head[:4] == b'RIFF' and head[8:12] == b'WEBP'
    if ext == '.mp3':
        return head.startswith(b'ID3') or head[:1] == b'\xff'
    if ext == '.m4a':
        return head[4:8] == b'ftyp'
    return False


def validate_document_upload(f):
    _check_size(f, 'document')
    ext = os.path.splitext(f.name)[1].lower()
    if ext not in DOCUMENT_TYPES:
        raise ValidationError('نوع الملف غير مسموح.')
    if not _sniff_document(ext, _head(f)):
        raise ValidationError('محتوى الملف لا يطابق امتداده.')
    return DOCUMENT_TYPES[ext]


def validate_video_upload(f):
    _check_size(f, 'video')
    ext = os.path.splitext(f.name)[1].lower()
    if ext not in VIDEO_TYPES:
        raise ValidationError('صيغة الفيديو غير مدعومة (MP4, MOV, WEBM).')
    head = _head(f)
    ok = head[4:8] == b'ftyp' if ext != '.webm' else head.startswith(b'\x1a\x45\xdf\xa3')
    if not ok:
        raise ValidationError('محتوى الملف ليس فيديو صالحاً.')
    return VIDEO_TYPES[ext]
