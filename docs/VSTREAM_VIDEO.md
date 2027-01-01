# VStream video hosting

Status: PR-V1 (catalog, config, module row) and PR-V3 (tables, webhook, reconcile, staff reads) of `LMS_VSTREAM_DESIGN`. Nothing is visible to students yet.

## What exists

- Signed feature `vstream_video` (`backend/core/features.py`): OFF by default, `released=False` (so
  `features_sign.py sign --all` never enables it), requires `lecture_studio`, `gated_since` empty. The control plane
  switches it on per client in the signed file (`docs/FEATURES_SIGNING.md`). Its key is generated into
  `features.gen.ts` of both apps (`scripts/flags.py gen`).
- Module row `vstream_video` in `backend/core/modules.py` (gated per view with `requires_feature`).
- App `backend/vstream/`: `factory.py` (`get_client()`), `POST /api/vstream/webhook/` (name
  `vstream-webhook`, real handler since PR-V3). Tables: see below. No UI.
- With the feature OFF the webhook answers 404 to everybody; the rest of the platform is unchanged.

## Feature versus config

The FEATURE says whether a client may use VStream; the CONFIG says whether this server has library credentials.
Feature ON but config incomplete: the endpoints answer 503 `{code: 'not_configured'}`. Feature OFF: 404.

## Environment (server `backend/.env.prod`, all EMPTY by default, never in git or chat)

| Name | Meaning |
| --- | --- |
| `VSTREAM_API_KEY` | library-scoped key (scopes videos:read, videos:write, playback:sign, analytics:read) |
| `VSTREAM_LIBRARY_UUID` | the client's library |
| `VSTREAM_SIGNING_KEY_ID` | optional: signing key id. Nothing reads it today (playback tokens are asked for with the API key) |
| `VSTREAM_SIGNING_SECRET` | optional: signing secret, the same |
| `VSTREAM_WEBHOOK_SECRET` | `whsec_*` of the library (webhook verification) |
| `VSTREAM_API_BASE` | optional API base override |
| `VSTREAM_ALLOWED_DOMAIN` | the student web host playback tokens are tied to |
| `VSTREAM_STAFF_DOMAIN` | the dashboard host (with its port when not 80/443), for the studio preview |

`vstream.factory.get_client()` returns `None` unless the API key, the library and the webhook secret are all set (and the Real client, from PR-V2's `vstream/client.py`, when they are; until V2 merges it returns `None` always). `VSTREAM_MODE=demo` selects the Demo client, honoured only with DEBUG on and no `DEPLOY_CLIENT_SLUG`; empty by default. Secrets are never logged or
serialised; the client object hides them from `repr`.

## Provisioning (one library per client)

1. The owner creates the library and its scoped key in the VStream dashboard (library settings: signed URLs on,
   allowed domain, webhook URL `https://<client-api-host>/api/vstream/webhook/`, events video.ready/failed/uploaded/
   deleted). Basic DRM (`aes128_signed`) by default.
2. With that key, read `GET /libraries/{lib}/signing-credentials` once: the webhook secret (the signing key id and
   secret in the same answer are optional).
3. The values go onto that client's server: from the control panel, or typed by a person with one command, both below
   (rotation yearly).
4. The control plane signs `vstream_video` for that client.

### Setting the values on a server

One command, typed by a person at a terminal of the client's server, as root:

```bash
sudo bash /usr/local/lib/edtech/video-install.sh \
  --library <library uuid> --site <domain>,www.<domain> --staff dashboard.<domain>
```

It asks two questions, with hidden input: the **API key**, then the **webhook secret**. Paste the value and press
Enter; Enter alone keeps the value already set. (`--signing` also asks for the optional signing key id and secret.)
Hosts are `host[:port]` without `https://`. Nothing typed is printed, logged or passed to another program.

Before the questions it shows which client this server is and its API address. A `--site` or `--staff` host outside the
domain of `PUBLIC_API_URL` is refused (the wrong server is the likely reason); `--other-domain` allows it for a client
whose sites really are on another domain. Hosts already set are not asked about again.

It writes only the seven `VSTREAM_*` lines above (not `VSTREAM_API_BASE`) of `backend/.env.prod`, then recreates
`django` and `worker` on the same images and waits until the stack is healthy: the API is away for about a minute, so
choose a quiet moment. If it does not become healthy, the old lines are put back by themselves. The same values again
change and restart nothing.

**Cut off half way** (power loss, a killed process): run the same command again, with Enter at both questions. Until the
stack is healthy the last working env file is kept in `.deploy/video-install.pending` (root 0600); the next run finishes
the restart, or goes back to that copy when the values do not work. Then it is removed. `--status` says when a run is
unfinished. Ctrl-C and a lost ssh session do not stop a restart that has begun.

The last line is one JSON line. **`ready: true`** means that the API key, the library, the webhook secret and the
student site are all set, so the server can talk to VStream; it does not prove that VStream accepts them (the first
upload does). `warning: "staff_domain_missing"` means the studio preview will not play. Two things stay separate: the
signed feature (step 4) and the Content-Security-Policy slots, which the command reminds you of when they are empty.

`sudo bash /usr/local/lib/edtech/video-install.sh --status` prints the same line, and asks and changes nothing.

| Exit | Meaning |
| --- | --- |
| 0 | `updated`, `unchanged`, or `ok` (`--status`) |
| 2 | a bad argument or answer, or no terminal (over ssh use `ssh -t`): nothing changed |
| 3 | a deploy is running: try again afterwards |
| 4 | not root, a configuration problem, or a stack that was not healthy before: nothing changed |
| 5 | the file could not be written: nothing changed |
| 6 | nothing changed: a host of another domain than this server's API (`other_domain`, see `--other-domain`), or another library is already set (`library_differs`). `--replace-library` changes it on purpose, and then both new secrets must be typed |
| 20 | not healthy with the new values: the old ones are back and healthy |
| 21 | going back failed too: a person looks at `docker compose logs django`. The last working values stay in `.deploy/video-install.pending`, and running the command again tries again |
| 130 | Ctrl-C at a question: nothing changed |

**Going back.** To stop using VStream, turn the signed feature off for that client: every VStream route answers 404 and
the values can stay. To return to earlier values, run the command again with them (`--replace-library` for an earlier
library); the script keeps no copy of old secrets once the stack is healthy, so they come from the owner's password store.

The command needs a release in which the signing pair is optional (the one that ships this script), and
`edtech-ops-setup.sh` of that release run once on the server to install it.

### Setting the values from the panel

The control panel can do the same without a person on the server: `ssh edtech-ops@<server> video-install set`, with the
values as ONE line of compact JSON on stdin (at most 4096 bytes), the keys in this order and nothing else:

```json
{"schema":"edtech-video-install/1","request_id":"<uuid>","client":"<slug>","library":"<uuid>","replace_library":false,"site":"<host>[,<host>]","staff":"<host>[,<host>]","api_key":"...","webhook_secret":"...","signing_key_id":null,"signing_secret":null}
```

`video-install show` takes the first three keys only (at most 256 bytes) and changes nothing.

It is the same script with the same guards, lock, way back and exit codes as above. What is different:

- `client` must be this server's own slug; it is checked before `backend/.env.prod` is looked at (`wrong_client`, exit 2).
- Both secrets always, 16 to 512 characters; the signing pair both or neither (`null`: what is set stays). Another library
  needs `"replace_library":true`, and a new signing pair too when one is set: the old pair belongs to the old library.
- Nothing like `--other-domain`, and a server without `PUBLIC_API_URL` is refused. That stays for a person at a terminal.
- It waits 10 s for a running deploy, not two minutes.
- After `updated` and `unchanged` a signed test event goes to `PUBLIC_API_URL` + `/api/vstream/webhook/`
  (`manage.py vstream_webhook_check`, which leaves no row): `webhook_check` is `ok`, `failed`, or `not_run` (the feature is off,
  or an image without the command). It proves the address and the secret in use, not that VStream sends to it. It never changes the exit code.

The answer is one JSON line: `step`, `action`, `request_id`, `status`, `set` (the seven, true or false), `fingerprints`,
`library`, `site`, `staff`, `ready`, `warning`, `restarted`, `webhook_check`, `reason`, `exit_code`: the values in force after the
run, never a secret. `set`, `fingerprints` and `ready` are `null` when the request was refused before the env file was read. A
fingerprint is the first 16 hex digits of HMAC-SHA256 with the library's uuid as the key over
`edtech-video/1:<name>:<value>`, for `api_key`, `webhook_secret`, `signing_key_id` and `signing_secret`; `null` for a value that is not set or is shorter
than 16 characters.

What protects it: only the panel's key reaches the dispatcher, which knows exactly these two words; sudo runs only this
file, pinned by its sha256, with exactly `show` or `set`; the values travel on stdin, never in a command, an environment or a
log; hosts of another domain and another client's request are refused; and nobody can read a value back with it.

## Tables, webhook, reconcile (PR-V3)

Four additive tables in app `vstream` (migration `0001_initial`, no `RunPython`, no change to an existing table):

| Model | Purpose |
| --- | --- |
| `VStreamVideo` | one video: `uuid` (unique), `library_uuid`, `title`, `status` (`UPLOADING PROCESSING READY FAILED ABANDONED DELETED`), `pipeline_stage`, `progress`, `failed_reason`, `duration_seconds`, `size_bytes`, `renditions`, `thumbnail_url`, `drm_scheme`, `created_by`, `created_at`, `ready_at`, `last_event_at`, `last_synced_at`; index `(status, last_synced_at)` |
| `VStreamWebhookEvent` | every verified delivery by unique `event_id` (`evt_*`): `event`, `video_uuid`, `library_uuid`, `created_at_remote`, `received_at`, `payload`, `result` (`applied duplicate ignored rejected`); no foreign key |
| `VStreamPlaybackGrant` | who asked to play which video (used from PR-V5): `user`, `lecture`, `user_ref`, `lecture_ref`, `video_uuid`, `issued_at`, `expires_at`; no token text |
| `VStreamUsageSnapshot` | one row per library and UTC day: `storage_bytes`, `bandwidth_bytes_day`, `views_day`, `play_seconds_total`, `videos_count`, `raw_json`, `fetched_at`; unique `(library_uuid, date)` |

**Kept forever** (Supervisor 24 Dec 15:44): no purge, no TTL, no cascade. Every foreign key is `SET_NULL` (a deleted user or
lecture nulls the link; `user_ref` / `lecture_ref` keep the ids), `Model.delete()` and `QuerySet.delete()` raise
`vstream.models.KeptForever`, nothing in the code deletes these rows, ; the one exception is the LOCAL demo command `seed_demo --remove`, which raw-deletes only the demo library's rows (fixed demo library uuid; the command refuses production)).
Any cleanup needs the Supervisor and the owner.

`POST /api/vstream/webhook/` (name `vstream-webhook`): feature gate first (OFF = 404), no JWT, authorised only by
`X-VStream-Signature` over the raw body (`vstream/signing.py`, 300 s window). Bad, missing, stale or future signature:
401, nothing stored (a log line and a cache counter with the reason only). Valid signature: the event is stored by
`event_id` and answered 200 `{ok, result}`: `applied`, `duplicate` (same id again: no effect), `ignored` (unknown video,
`security.event`, unknown event) or `rejected` (a signed event of ANOTHER library, or no id: nothing changes; 2xx so
VStream does not retry it). Throttle scope `vstream_webhook` (`THROTTLE_VSTREAM_WEBHOOK`, default 600/min). Player addresses: `vstream_ticket`
(`THROTTLE_VSTREAM_TICKET`, default 20/min per viewer), because the key's 600 calls a minute serve everybody. After a 429
the whole server waits as long as VStream asked (at most 120 s), through the cache.

State machine (`vstream/services.py`, shared by the webhook and the reconcile task): `UPLOADING -> PROCESSING -> READY | FAILED`.
`READY` is never downgraded (only `video.deleted` ends it), `DELETED` is final, `FAILED -> READY` is allowed (a reprocess),
`FAILED -> PROCESSING` only from a status poll or a strictly newer event, `ABANDONED` can still become ready or failed.
The webhook does not call VStream (answers inside the time limit); a wrong `FAILED` is corrected by a later `video.ready`.

Reconcile and usage (`vstream/tasks.py`, Celery tasks `vstream.tasks.reconcile_videos` and `vstream.tasks.snapshot_usage`,
checking the feature when they run, so OFF is a logged no-op): reconcile polls `get_status` for `UPLOADING|PROCESSING` videos older than 2 minutes, a 404
marks the row `DELETED`, a 429 stops the run, a day-old `UPLOADING` row becomes `ABANDONED` (rows kept). The usage task stores one
snapshot per day (idempotent upsert; the trend backfills missing days). **Scheduling:** this repository runs a Celery
worker only (`docker/backend/entrypoint.sh`, role `worker`); there is no `celery beat` process and no beat schedule anywhere,
so the tasks are not scheduled by themselves. Call them from whatever the server uses (a `celery beat` container with
`reconcile_videos` every 5 minutes and `snapshot_usage` daily at 00:30 UTC, or a cron `celery -A project call ...`). Until
then a lost webhook stays unrecovered. The feature gate makes these tasks no-ops while OFF.

Staff reads (feature + dashboard access + `courses.view_lecture`, the lecture studio's rule): `GET /api/vstream/videos/`
(`?status=`, `?search=`, paginated) and `GET /api/vstream/videos/<uuid>/`. Students and anonymous get 401/403; OFF is 404.

Local demo: `seed_demo` adds five videos (ready, processing 60 %, failed with a reason, abandoned, ready but not on its lecture), 30 days of usage and
webhook events (all under the demo library uuid). Probe `staff /studio · VStream videos` in
`core/seed_coverage_map.py`; sign `vstream_video` (`features_dev sign --enable ...,lecture_studio,vstream_video`) to see it.

## Staff upload (V4, server)

All routes need the signed feature (OFF is 404), dashboard access, the lecture studio's write permission and the right to
edit that lecture.

- `POST /api/vstream/upload-session/` `{lecture_id, filename, size_bytes, sha256?}` -> `{video_uuid, tus_upload_url,
  tus_metadata, expires}` and nothing else. MP4 / MOV / MKV / WEBM up to 4 GB. The browser uploads to VStream directly
  (TUS); it never gets the library key and never sends the staff token there. A new session replaces an unfinished one
  (kept as ABANDONED); while a video is processing the answer is 409 `processing`.
- `GET /api/vstream/upload-status/<uuid>/` for polling; asks VStream at most every 30 s while the video is not final.
- READY puts the video on its lecture ONCE per upload (`attached_at`): a repeated event never undoes a later staff change,
  and only the lecture's latest upload counts (an older one never comes back).
- When putting it there fails, the webhook still answers 200 and the row stays READY. The failure is counted
  (`attach_failures`, `attach_retry_at`) and tried again after 1, 5, 15 and 30 minutes (`services.ATTACH_GAPS`): each failed
  try queues the next one for the worker (`vstream.tasks.retry_attach`), so this needs no beat. The row is the truth, not the queue:
  Redis keeps nothing over a restart, so each time the worker connects to the broker (its own start, or Redis coming back)
  a worker step (`vstream/worker.py`) queues `resume_attach_retries`, which tries what is due, also READY videos that were never
  tried, and queues the rest again. The same event delivered again finishes an attach that never happened, and `reconcile_videos`
  does the due ones too where something runs it. After the fifth failure it is one `ERROR` in the log, which reaches Sentry
  when `SENTRY_DSN` is set (docs/ERROR_MONITORING.md; off by default, then it is only in the container log).
- A late try compares the lecture's video fields with those it had at READY (`attach_over`, a digest). Staff changed or
  removed the video: the tries stop (a `WARNING`, no alert) and staff decide. A new title changes nothing. A row without the
  digest is not tried by itself: one `ERROR`, and staff decide.
- The studio payload says `vstream.attach`: `retrying` (a try is planned and not overdue), `failed` (used up, 2 minutes
  overdue, or never tried) or null; the panel shows both with "Put it on the lecture".
- `POST /api/vstream/videos/<uuid>/reprocess/` for a failed video, or a READY one its lecture did not take (put there at
  once, VStream is not asked; 503 `attach_failed` when that fails again). `DELETE /api/vstream/videos/<uuid>/` detaches it and
  marks the row DELETED (kept; a lecture that plays something else by now keeps it); `?remote=1` also deletes the copy on VStream.
- Refusals: `{code, detail}`. Optional storage warning: `VSTREAM_STORAGE_QUOTA_BYTES`, `VSTREAM_STORAGE_WARN_PERCENT`
  (both 0 = off).
- Local demo only: `/api/vstream/demo-tus/<uuid>/` stands in for VStream's upload server and keeps no bytes.

## Student playback (V5)

`GET /api/courses/<course>/lectures/<id>/vstream/`: the same checks as opening the lecture, then `{status: 'READY',
embed_url, token_expires_at}`, or `{status}` alone while the video is not ready. The address is asked from VStream
(`POST /libraries/{lib}/playback-tokens`, scope `playback:sign`) for one viewer (`lms-u<id>`) and the site
`VSTREAM_ALLOWED_DOMAIN` (required, else 503). It lasts at most 15 minutes (never past the end of
the student's access; the player asks for a new one while it plays) and carries the student's name (whole words, up to 20 characters), phone and the date as the player's moving watermark.
**Both are sent to VStream.** Each issue is recorded (`VStreamPlaybackGrant`, no token).

**The token's end does not stop an open player.** Tried on 30 Dec 2026: with a token of 60 seconds, the player still got
playlists and video parts 30 seconds after the token's end, and the media address inside it names an end 4 hours after its
start. So our page asks for a new address at 80 % of the token's time, keeps it without touching the player (a new load
stops the picture for 2 to 3 seconds), and takes the player away when the server says that the access ended (403, 404).
This is done by the page: someone who changes the page in their browser can go on with the lecture they had open, up to
that media address's end. A new lecture, or the same one opened again, always needs a new token.

Not covered by VStream's public documents, so **unconfirmed until the first real test**: the field names of the playback
and upload answers (a warning logs the names received), and the player's frame messages (`vstreamEngine.ts`).

## Later PRs

V2 client, fakes and signing; V3 models, webhook, reconcile, usage snapshots; V4 staff upload; V5 student playback;
V6 tracking and library list; V7 usage screen; V8 release switch.

### Studio screen (staff)

With `vstream_video` on, the lecture studio (both layouts) shows `VStreamPanel` instead of the server upload. The browser
sends the file straight to VStream (`dashboard/src/pages/studio/tusUpload.ts`: TUS 1.0.0, 10 MiB pieces, goes on after a
dropped connection, never carries the staff token; https only, or the API's own origin for the local demo). Closing the
page stops the upload; choosing the same file again in that browser within a day goes on with it (the upload URL is kept
in `localStorage` and dropped with the last byte, when the video is removed, or after a day). After the last byte the screen says "processing", also after a reload. While the browser is offline it waits; a request that stands still for 60 s is dropped. The studio payload has `vstream` only while the feature is on: the
latest upload and `playing`, the uuid the lecture plays now ("remove" removes that one).

**Before the feature is turned on for a client:** fill the Content-Security-Policy slots of that server
(`$csp_player` on both sites, `$csp_upload` on the dashboard; CONTENT_SECURITY_POLICY.md "Turning on VStream"). They
are empty in the templates, so until then the browser blocks the player and the upload. The upload host must also allow
the dashboard's origin (CORS) and expose `Upload-Offset`.

### Studio preview (staff)

A ready VStream lecture previews in the studio (both layouts). The studio payload says `preview: {kind: 'vstream'}`
(only while the feature is on) and the player asks `GET /api/vstream/lectures/<id>/playback/`: the studio's read rule
(dashboard access + `courses.view_lecture`), viewer `lms-staff<id>`, watermarked with the staff member's own name, phone and the date, not counted as a student, and
recorded in `VStreamPlaybackGrant`. The token lasts 10 minutes and the preview renews it as the student's page does.

Their player answers `frame-ancestors 'self' https://<allowed_domain> http://<allowed_domain>`, so the token must name
the app that shows the frame, with its port when that is not 80 or 443. The studio preview therefore uses
`VSTREAM_STAFF_DOMAIN` (the dashboard), never `VSTREAM_ALLOWED_DOMAIN` (the student app); not set = 503
`not_configured`.

**Two names for one site** (e.g. `example.com` and `www.example.com`, which the nginx template serves both):
`VSTREAM_ALLOWED_DOMAIN` and `VSTREAM_STAFF_DOMAIN` take a comma list of `host[:port]`, such as
`example.com,www.example.com`. The token names the entry equal to the host of the page's `Origin` (any case, default
ports dropped); with no match or no `Origin`, the first. An `Origin` that is not listed is never used.

**Frame protocol** (seen from the real player): messages are `{source: 'vstream-player', version: 1, videoUuid, event,
currentTime, duration, percent, paused, muted, errorCode?}`; `event` is one of `ready play pause timeupdate seeked
ended error resize`. Commands: `{source: 'vstream-host', command: 'play'|'pause'|'seek', time}`. The address takes
`t=<seconds>`.
The studio preview shows only VStream's own controls (the library's player settings decide them): no bar or click shield
of ours; our timeline marks chapters and questions (a click on a mark goes there) and follows the player's messages.
**Full screen is ours**, for students and staff: a button on the player puts the whole box in full screen, with the
watermark and the questions in it; where a browser does that for videos only (iPhone), the box fills the page. The address takes `color=<rrggbb>` (the brand colour of the page and theme,
as the student player sends it); a theme change loads the player again at the same second, never while it plays. A blocked frame fires `load` too: the player counts as running only once it sends a
message, and none in 20 s is an error.

**Library settings each client's library needs** (`PUT /libraries/<uuid>`, `player_settings_source: "custom"` with the
whole `player_settings`; the address cannot switch them):
- `features` off, all nine: `screenshot`, `screenshotEditor`, `pip`, `airplay`, `download` (they give away the picture or
  show it without the watermark), `featuresModal` (the "shortcuts and player features" button and its panel), `notes`
  and `repeat` (off, they leave the settings menu; on, their panels would lie under our strip around the bar and lose
  clicks), and `fullscreen` (also out of `controls`). `shortcuts`, the keys for play, seek and sound, stays on.
- `fullscreen` stays off: on, F and a double click open their own full screen (seen on 30 Dec 2026; in Chrome it stays
  inside the frame, on an iPhone it could be Apple's player, without the watermark). Off, they do nothing.

**Our full-screen button sits in their bar.** Places from the right edge, measured on 30 Dec 2026; measure again when
they change their bar. In a frame up to 860 px wide their CSS shows a full-screen button all the same, which does
nothing: ours lies over it without a picture (8 px from the edge, 24 wide, up to a box of 380 px; then 12 px, 28 wide).
Wider, their bar ends with the settings, and ours takes the place of their "fill the screen" button beside them (40 px,
28 wide; from 1280 px 46 px, 32 wide). That button has no setting and no address parameter; between 621 and 860 px a
blurred spot covers it. Their frame never says whether its bar is shown:
`useVstreamBar` follows the mouse instead, and, while the video plays, a narrow strip around the bar and its menu's corner tells it that the mouse
went there. A very fast mouse can jump over the strip: on
its way down, ours fades after 2 s and theirs is seen in its place (the press still opens our full screen); on its way
up, ours stays until the next move. A play from their own button tells us nothing about the mouse:
after 2 s ours fades and theirs is seen in its place, until the mouse touches ours or leaves
the bar; the same for a mouse that jumps straight into the menu's corner (our page gets no event at all, measured on 31 Dec). A mouse that rests in the menu's corner
counts as on the bar: ours stays shown there. On a touch
screen wider than 860 px ours stays shown.
Our layers never lie over their bar with its seek slider (72 px) or its menu's corner, 360 px wide and 340 px high: the
menu's largest pages measure 332 px (speed) and 310 px (quality) from the corner.

Also `watermark_settings.font_size: "sm"`: they write the watermark on one line and cut it at the edge, and in "md" name, phone
and date do not fit a phone (390 px). Their bar has the current time only; no setting for the total was found.

### Local demo player

With `VSTREAM_MODE=demo` (DEBUG only, never a deployed stack) and `vstream_video` signed, both players get
`/api/vstream/demo-player/<uuid>/`: a local stand-in page that speaks the same postMessage protocol, with no video and
no network. Neither domain setting is needed. `seed_demo`, run with both on, adds the lecture "Demo lecture:
VStream player" to the free course (hidden again by a run with either off).
