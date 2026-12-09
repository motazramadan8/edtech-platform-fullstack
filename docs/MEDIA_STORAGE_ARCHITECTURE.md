# Media Storage Architecture

**Current mode: `MEDIA_BACKEND=local`** (decided 2026-11-20: no S3 yet; development, testing and the
current deployment use the server's local disk). AWS S3 (`s3`) and Cloudflare R2 (`r2`) are opt-in, per server,
by env names only; no code change is needed to adopt either. A server that sets nothing stays on local disk.
Turning R2 on for a client: §6.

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

### S3 / R2 mode (opt-in)
* `default` → private bucket (`PrivateS3Storage`, pre-signed GET URLs, `AWS_QUERYSTRING_EXPIRE`).
* `public` → public bucket (or, without one, the private bucket with 7-day signed URLs).
* Optional CloudFront: set `AWS_CLOUDFRONT_DOMAIN`, `AWS_CLOUDFRONT_KEY_ID`, `AWS_CLOUDFRONT_KEY`
  → django-storages emits CloudFront **signed URLs** for the private distribution (OAC to the bucket).
* Credentials: prefer an IAM instance role; keys only via env (`backend/.env.prod`), never in the frontend.
* **R2** (`MEDIA_BACKEND=r2`) uses the same two storage classes over R2's S3 API
  (`media_access/storage_settings.py`): endpoint `https://<account>.r2.cloudflarestorage.com`, region `auto`,
  SigV4 (`s3v4`), `path` addressing by default. No CloudFront signer: R2 custom domains cannot serve presigned
  URLs, so private files are always presigned on the S3 endpoint. R2 has no object ACLs, so a public bucket is
  only reachable through its custom (or r2.dev) domain (`R2_PUBLIC_DOMAIN`); without one, public assets stay in the
  private bucket, presigned for 7 days.
* Every upload (S3 or R2) carries `Content-Type` from `media_access.signing.guess_type` (`.ts` → `video/mp2t`,
  `.m3u8` → `application/vnd.apple.mpegurl`) and `Cache-Control` (`private, max-age=3600`; public bucket
  `public, max-age=86400`).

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

Uploaded videos are transcoded into AES-128 encrypted HLS (`courses/hls.py`, Celery task
`transcode_lecture_hls`): ffmpeg writes to a temp dir, then `hls.upload_dir` saves playlists and segments under
`courses/hls/<lecture>/<version>/` on the **default (private) storage**, i.e. local disk, S3 or R2 per
`MEDIA_BACKEND`. The AES key is written only outside that output dir, deleted after ffmpeg, kept in the database
(`Lecture.hls_key`) and served by Django (`/api/courses/hls/<token>/key`) after the access check: it is never
stored in a bucket. Master and variant playlists are read from storage by Django and rewritten per request; each
segment line becomes a short-lived signed URL (`/api/media/f/<token>/` locally, a presigned GET on S3 / R2), with
`MEDIA_VIDEO_SIGNED_URL_TTL`. The paused gate (`core.suspension`, PR 174) refuses master and key for students;
segments alone are encrypted and useless. **Rejected:** MediaConvert / DRM. Residual risk: a signed URL can be
shared during its validity.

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

### The copy command: `migrate_media_to_bucket`
(old name `migrate_media_to_s3` still works.) Copies every file under `MEDIA_ROOT` (uploads **and** HLS output)
to the configured bucket, with the object key = the database value, so no row changes. Public prefixes go to the
public storage, the rest to the private one.

| Option | Effect |
|---|---|
| `--dry-run` | writes nothing; with a bucket configured, reports each file as `missing` / `differs` (OK ones are counted) |
| (none) | uploads missing or different files, then reads each back (HEAD) and checks size + ETag |
| `--verify-only` | uploads nothing; fails unless every local file is in the bucket with the same size and ETag |
| `--prefix courses/hls/` | only keys under a prefix |
| `--size-only` | compare sizes only (S3 with SSE-KMS, whose ETag is not an MD5) |
| `--source /app/media` | another local root |

Idempotent and resumable: matching objects are skipped, an interrupted run leaves no partial object (single PUT up
to 4 GiB, multipart above, both whole-object), a failure is reported and the run goes on; rerun to finish. It never
deletes a local file, a database row or a bucket object.

### Local → S3 (later)
1. Create buckets (private: Block Public Access ON, SSE-S3 or KMS, versioning ON) and IAM policy
   (`s3:GetObject/PutObject/DeleteObject/ListBucket` on those buckets only).
2. `python manage.py migrate_media_to_bucket --dry-run` (reports private/public split).
3. Set `MEDIA_BACKEND=s3` + `AWS_*`, run the copy, then `--verify-only`.
4. Deploy; spot-check a document, a video and a thumbnail.
5. **Rollback:** set `MEDIA_BACKEND=local` and redeploy — local files were never modified. Files uploaded
   while on S3 must be synced back (`aws s3 sync s3://<private> backend/media`) before rolling back.

Local → R2: §6.

`python manage.py backfill_media_metadata` fills document size/type and queues video metadata jobs for
pre-existing uploads.

## 6. Runbook: turn on Cloudflare R2 for a client

One server, one client, one pair of buckets. Nothing here is in the repo per client: env names only, values in that
server's `backend/.env.prod`. Order: **copy → verify → flip env → restart → keep local for rollback.**

### 6.1 In Cloudflare (the owner)
1. **Buckets** (R2 → Create bucket): `<slug>-media-private`; optionally `<slug>-media-public` for thumbnails and
   branding. Pick the location hint near the users; a jurisdiction (e.g. EU) changes the endpoint
   (`https://<account>.eu.r2.cloudflarestorage.com`, set it as `R2_ENDPOINT_URL`).
2. **Private bucket stays private:** no public access, no r2.dev URL, no custom domain. Files are served only by
   presigned URLs on the S3 endpoint.
3. **Public bucket (optional):** Settings → Custom Domains → connect `media.<domain>` (a zone on Cloudflare). The
   r2.dev URL is rate-limited and for testing only. R2 ignores object ACLs: "public" is the bucket's domain.
4. **CORS** on the private bucket (Settings → CORS policy). hls.js fetches playlists from the API but segments from
   R2 with XHR, so the student site and the dashboard (staff preview) need it; `Range` is for video seeking:
   ```json
   [
     {
       "AllowedOrigins": ["https://example.com", "https://www.example.com", "https://dashboard.example.com"],
       "AllowedMethods": ["GET", "HEAD"],
       "AllowedHeaders": ["Range"],
       "ExposeHeaders": ["Content-Length", "Content-Range", "ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
   The public bucket needs the same (`GET` only) if a page reads its images with `fetch` or as WebGL/canvas
   textures (`crossOrigin = 'anonymous'`); plain `<img>` needs no CORS.
5. **API token** (R2 → Manage R2 API tokens → Create): permission **Object Read & Write**, **specific buckets
   only** = this client's bucket(s), no TTL or the client's contract length. Never an account-wide or Admin token.
   Note the Access Key ID, the Secret Access Key (shown once) and the account id.

### 6.2 On the server (`backend/.env.prod`, names only)
| Name | Value |
|---|---|
| `MEDIA_BACKEND` | `r2` (set **last**, step 6.4) |
| `R2_ACCOUNT_ID` | account id (or `R2_ENDPOINT_URL` for a jurisdiction endpoint) |
| `R2_PRIVATE_BUCKET` | private bucket name |
| `R2_PUBLIC_BUCKET`, `R2_PUBLIC_DOMAIN` | optional, both or neither: public bucket and its custom host (`media.<domain>`, no path) |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | the token's S3 credentials (secret) |
| `R2_ADDRESSING_STYLE` | optional: `path` (default) or `virtual` |
| `MEDIA_SIGNED_URL_TTL`, `MEDIA_VIDEO_SIGNED_URL_TTL` | ≤ `604800` (7 days, the presign maximum); defaults 900 / 3600 are fine |

Django refuses to start with `MEDIA_BACKEND=r2` if a required name is missing, a TTL exceeds 7 days, or a public
bucket has no domain.

### 6.3 CSP (`$csp_media` in the student and dashboard nginx sites)
Set it **before** the flip, in both sites' TLS server block (CONTENT_SECURITY_POLICY.md):
```nginx
set $csp_media "https://<account>.r2.cloudflarestorage.com https://media.<domain>";
```
The first origin is where presigned URLs point (`path` style; with `virtual` it is
`https://<private-bucket>.<account>.r2.cloudflarestorage.com`; with a jurisdiction, that host). The second only with
a public bucket. One slot covers `img-src` (thumbnails, question images), `media-src` (MP4 fallback),
`connect-src` (HLS segments via hls.js) and `frame-src` (signed PDFs in an `<iframe>`). The API site needs nothing:
playlists and keys still come from the API. Leaving `$csp_media` empty with R2 on blocks video, PDFs and images.

### 6.4 Switch
1. **Copy** while the site still runs on local. Add the `R2_*` names to `backend/.env.prod` now (ignored while
   `MEDIA_BACKEND=local`) and switch only this one-off container: `docker compose run --rm -e MEDIA_BACKEND=r2
   django python manage.py migrate_media_to_bucket --dry-run`, then the same without `--dry-run`. Long runs can
   be repeated: verified objects are skipped.
2. **Verify:** `migrate_media_to_bucket --verify-only` must end with `missing=0 differs=0`.
3. **Flip env:** `MEDIA_BACKEND=r2` in `backend/.env.prod`; `$csp_media` set (6.3); nginx reload check.
4. **Restart** the `django` and `worker` services (both read the storage settings at start). Run `--verify-only`
   once more to catch files uploaded between steps 2 and 4, and copy them (`migrate_media_to_bucket` again).
5. Spot-check as a student: a lecture (HLS plays, Network shows segments from R2 and the key from the API), a PDF,
   a thumbnail; as staff: an upload, then its transcode. No CSP line in the console.
6. **Keep local media** (`backend/media/`, and its backups) untouched for rollback; delete it only after an agreed
   period, by hand. Nothing in the platform ever deletes it.

### 6.5 Rollback
Set `MEDIA_BACKEND=local`, restart `django` and `worker`, leave `$csp_media` as is (harmless) or empty it. Local files
were never changed. Files uploaded while on R2 exist only in R2: copy them back first (e.g. `rclone copy
r2:<private-bucket> backend/media` with the same token), then flip.

### 6.6 Limits and notes
* Presigned URLs live at most **7 days** (SigV4): both TTLs are capped at 604800 s, and public assets without a
  public bucket get exactly 7-day URLs (API responses re-sign them on every request).
* Presigned URLs work only on the S3 endpoint, never on a custom domain, so `$csp_media` always lists the endpoint.
* The download-tool guard (`tracking.protection`) runs on the API's master, variant and key requests; segment GETs
  on R2 are not seen by Django (they are encrypted; the key request is the check).
* Uploads still go through Django (proxy mode, `media_access/video_storage.py`); direct browser → R2 uploads
  (presigned multipart) are not implemented, so the CORS above needs no `PUT`.
* Egress from R2 is free; Class A (writes) and Class B (reads, incl. each presigned segment GET) operations are
  billed per million.

