"""One storage interface for lecture video: upload, transcoder input/output, signed delivery.

The lecture studio (interactive.studio_views) goes ONLY through `video_storage()`, so moving storage to Cloudflare
R2 (next task) means adding one implementation here: the studio and its frontend already understand both upload
ticket modes. Today's implementation wraps exactly the existing code (FileField on the default storage,
courses.hls.upload_dir / delete_dir, media_access.signing), so nothing about where or how files are stored changes.
The existing Library form, Celery tasks and HLS views are NOT rewired in this change (docs/design/interactive-lectures.md §5).

Upload ticket (what the studio's browser does next):
  proxy  (today)  {"mode": "proxy", "method": "POST", "url": <path on the API origin>, "field": "video_file"}
                  multipart POST through Django; the browser reports real progress from xhr.upload.onprogress.
  direct (R2)     {"mode": "direct", "parts": [...presigned PUT URLs], "complete_url": ...}   (not implemented)
  tus (VStream)   {"video_uuid", "tus_upload_url", "tus_metadata", "expires"}   (VStreamVideoStorage, `mode = 'tus'`; the
                  route that serves it is tus-only, so the body has no `mode` key. The browser uploads straight to
                  VStream in 10 MiB chunks and NEVER sends the staff token there)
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
    """The current behaviour: Django's default (private) storage, local disk or S3 per MEDIA_BACKEND."""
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


class VStreamVideoStorage:
    """Third ticket mode, `tus` (docs/VSTREAM_VIDEO.md). Only the studio's VStream upload view uses it, and only while
    the signed feature `vstream_video` is on; DjangoVideoStorage and the proxy path are untouched. The ticket carries
    exactly these four fields: never the library key, never a signing or webhook secret."""
    mode = 'tus'
    TICKET_KEYS = ('video_uuid', 'tus_upload_url', 'tus_metadata', 'expires')

    def begin_upload(self, lecture, *, request, filename, size, user=None, sha256=None, client=None):
        from vstream import upload
        video, session = upload.create_session(lecture, user or request.user, filename, size, sha256, client=client)
        url = session['tus_upload_url']
        if url.startswith('/'):                     # the local demo's stub route: make it absolute for the browser
            url = request.build_absolute_uri(url)
        meta = session.get('tus_metadata')
        return {'video_uuid': video.uuid, 'tus_upload_url': url, 'tus_metadata': meta if isinstance(meta, dict) else {},
                'expires': session['_expires'].isoformat()}


def vstream_video_storage() -> VStreamVideoStorage:
    return VStreamVideoStorage()


def video_storage() -> VideoStorage:
    return DjangoVideoStorage()
