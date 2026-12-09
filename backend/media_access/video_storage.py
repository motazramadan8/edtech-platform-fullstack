"""One storage interface for lecture video: upload, transcoder input/output, signed delivery.

The lecture studio (interactive.studio_views) goes ONLY through `video_storage()`. Cloudflare R2 already works
through DjangoVideoStorage (MEDIA_BACKEND=r2, uploads proxied by Django); direct browser uploads to R2 would add one
implementation here: the studio and its frontend already understand both upload ticket modes. Today's implementation wraps exactly the existing code (FileField on the default storage,
courses.hls.upload_dir / delete_dir, media_access.signing), so nothing about where or how files are stored changes.
The existing Library form, Celery tasks and HLS views are NOT rewired in this change (docs/design/interactive-lectures.md §5).

Upload ticket (what the studio's browser does next):
  proxy  (today)  {"mode": "proxy", "method": "POST", "url": <path on the API origin>, "field": "video_file"}
                  multipart POST through Django; the browser reports real progress from xhr.upload.onprogress.
  direct (R2)     {"mode": "direct", "parts": [...presigned PUT URLs], "complete_url": ...}   (not implemented)
"""
from typing import BinaryIO, Protocol

from django.core.files.storage import default_storage
from django.urls import reverse


class VideoStorage(Protocol):
    def begin_upload(self, lecture, *, request, filename: str, size: int) -> dict: ...
    def save_upload(self, lecture, uploaded_file) -> str: ...
    def open_source(self, name: str) -> BinaryIO: ...
    def save_tree(self, local_dir: str, prefix: str) -> None: ...
    def delete_tree(self, prefix: str) -> None: ...
    def signed_url(self, field_file, *, request) -> str | None: ...


class DjangoVideoStorage:
    """The current behaviour: Django's default (private) storage, local disk, S3 or R2 per MEDIA_BACKEND."""
    mode = 'proxy'

    def __init__(self, storage=None):
        self.storage = storage or default_storage

    def begin_upload(self, lecture, *, request, filename, size):
        # A path, not an absolute URL: the dashboard resolves it against its own API base and sends the staff token
        # only to that origin (dashboard pages/studio/uploadTarget.ts).
        url = reverse('studio-lecture-upload-file', kwargs={'pk': lecture.pk})
        return {'mode': 'proxy', 'method': 'POST', 'url': url, 'field': 'video_file'}

    def save_upload(self, lecture, uploaded_file):
        """Attach the file exactly as the Library form does: Lecture.video_file (upload_to courses/lectures/)."""
        lecture.video_file = uploaded_file
        return lecture.video_file.field.generate_filename(lecture, uploaded_file.name)

    def open_source(self, name):
        return self.storage.open(name, 'rb')

    def save_tree(self, local_dir, prefix):
        from courses import hls
        hls.upload_dir(local_dir, prefix, storage=self.storage)

    def delete_tree(self, prefix):
        from courses import hls
        hls.delete_dir(prefix, storage=self.storage)

    def signed_url(self, field_file, *, request):
        from media_access.signing import video_url
        return video_url(field_file, request)


def video_storage() -> VideoStorage:
    return DjangoVideoStorage()
