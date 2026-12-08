# Media Storage Architecture

**Current mode: `MEDIA_BACKEND=local`** (decided 2026-11-20: no S3 yet; development, testing and the
current deployment use the server's local disk). S3 is an opt-in configuration switch; no code change is
needed to adopt it later.

## 1. File classes

| Class | Fields | Storage | Delivery |
|---|---|---|---|
| Public assets | `Course.thumbnail`, `CourseModule.image`, `Lecture.thumbnail`, `branding/*` | `public` storage | Plain URL (`/media/courses/thumbnails/…`) |
| Student identity documents | `birth_certificate`, `national_id_card`, `residence_permit`, `original_nationality_doc`, `passport_copy` | `default` (private) | Signed URL, only to staff with `media_access.view_student_documents` |
| Paid lecture videos | `Lecture.video_file` | private | Signed URL (4 h TTL), only after license + course-reachability check |
| Course documents | `Document.file` | private | Signed URL (15 min TTL), same checks |
| Assessment attachments | `Question.image` | private | Signed URL, only inside an authorized assessment response |

Public prefixes are declared once in `media_access/storage.py::PUBLIC_PREFIXES` and mirrored in
`deploy/nginx/api.conf` and the DEBUG-only dev route in `project/urls.py`.

## 2. Authorization flow (both backends)

```mermaid
sequenceDiagram
  participant B as Browser
  participant D as Django
  participant N as Nginx (local) / S3 (s3)
  B->>D: GET /api/courses/7/documents/12/  (Bearer JWT)
  D->>D: approved student? license for course 7? document 12 reachable in course 7?
  D-->>B: {"file": "<short-lived signed URL>"}
  B->>N: GET signed URL (no JWT needed — the URL is the capability)
  N-->>B: file (or 404 when expired/tampered)
```

Changing the storage backend alone never authorizes anything: authorization happens in the view/serializer
**before** a URL is minted (`media_access/signing.py`).

### Local mode (current)
* Signed URL = `/api/media/f/<token>/` — `django.core.signing` payload `{name, expiry, download}`; tampered
  or expired tokens → 404; path traversal rejected.
* Production (`DEBUG=False`, `MEDIA_USE_X_ACCEL=True`): Django validates the token and answers with
  `X-Accel-Redirect: /protected-media/<name>`; Nginx streams the file from an `internal` location (supports
  range requests → video seeking, keeps gunicorn workers free).
* Development: Django streams the file itself (`FileResponse`).
* Nginx denies every `/media/` path that is not a public prefix.

### S3 mode (future, opt-in)
* `default` → private bucket (`PrivateS3Storage`, pre-signed GET URLs, `AWS_QUERYSTRING_EXPIRE`).
* `public` → public bucket (or, without one, the private bucket with 7-day signed URLs).
* Optional CloudFront: set `AWS_CLOUDFRONT_DOMAIN`, `AWS_CLOUDFRONT_KEY_ID`, `AWS_CLOUDFRONT_KEY`
  → django-storages emits CloudFront **signed URLs** for the private distribution (OAC to the bucket).
* Credentials: prefer an IAM instance role; keys only via env (`backend/.env.prod`), never in the frontend.

## 3. Video sources

`Lecture.video_source ∈ {NONE, UPLOAD, EXTERNAL}`; exactly one source is used
(`courses/video.py`). External URLs must be `https://`; provider (`YOUTUBE`, `VIMEO`, `OTHER`) and id are
derived server-side. Switching source clears the other one. New providers: add a regex to `PROVIDERS`
and a renderer in the frontend player. Vimeo is no longer a lecture video source (YouTube + upload):
`VIMEO` stays a valid stored provider for existing rows, but a new or changed Vimeo link is refused
(`RETIRED_PROVIDERS`).

Uploaded videos: `ffprobe` metadata (duration, resolution, size) is extracted by the Celery task
`courses.tasks.extract_video_metadata`, queued on commit — never in `save()` or the request. Without a
broker (dev/tests) tasks run eagerly; missing `ffprobe` degrades to size-only metadata.

**Rejected:** HLS transcoding / MediaConvert / DRM — expensive and unjustified at current scale. Signed
progressive MP4 delivery (local or CloudFront) is sufficient. Residual risk: a signed video URL can be
shared during its 4 h validity.

## 4. Upload validation (`media_access/validators.py`)

| Kind | Allowed | Limit (env) | Content check |
|---|---|---|---|
| Images | JPEG, PNG, WEBP, GIF (no SVG) | `UPLOAD_MAX_IMAGE_MB` (8) | Pillow decode + verify |
| Documents | pdf, doc(x), xls(x), ppt(x), jpg/png/webp, mp3, m4a | `UPLOAD_MAX_DOCUMENT_MB` (50) | magic bytes per extension |
| Videos | mp4, m4v, mov, webm | `UPLOAD_MAX_VIDEO_MB` (2048) | `ftyp` / EBML header |

Upload permission is enforced by RBAC on the endpoint (students upload only identity documents during
registration; everything else is staff-only).

## 5. Migrating existing files

### Local (now) — nothing to move
File paths are unchanged; protection is configuration (Nginx + signed URLs). After deploying, verify:

```bash
curl -I https://api.<domain>/media/student_docs/national_ids/<any>.png   # → 404
curl -I https://api.<domain>/media/courses/thumbnails/<file>.png          # → 200
```

### Local → S3 (later)
1. Create buckets (private: Block Public Access ON, SSE-S3 or KMS, versioning ON) and IAM policy
   (`s3:GetObject/PutObject/DeleteObject/ListBucket` on those buckets only).
2. `python manage.py migrate_media_to_s3 --dry-run` (reports private/public split; locally: 22 private, 3 public).
3. Set `MEDIA_BACKEND=s3` + `AWS_*`, run `python manage.py migrate_media_to_s3` (idempotent, keeps keys
   identical to DB values, never deletes local files).
4. Deploy; spot-check a document, a video and a thumbnail.
5. **Rollback:** set `MEDIA_BACKEND=local` and redeploy — local files were never modified. Files uploaded
   while on S3 must be synced back (`aws s3 sync s3://<private> backend/media`) before rolling back.

`python manage.py backfill_media_metadata` fills document size/type and queues video metadata jobs for
pre-existing uploads.
