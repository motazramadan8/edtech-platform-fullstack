# Content-Security-Policy (enforcing)

Status: **enforcing in the templates**. The host nginx templates (`deploy/nginx/frontend.conf`, `dashboard.conf`,
`api.conf`) send the enforcing `Content-Security-Policy` header: a browser **blocks** every load the policy does not
allow. No template sends `Content-Security-Policy-Report-Only` any more; CI fails if one does, or if a site server
block or a location with its own `add_header` lacks the enforcing header (`scripts/check-nginx-csp.py`,
`scripts/check-nginx-templates.sh`).

What `scripts/check-nginx-csp.py` checks (tests: `scripts/tests/test_nginx_csp.py`):

- every server block of `frontend.conf`, `dashboard.conf` and `api.conf` sends exactly one enforcing
  `Content-Security-Policy … always;`, and every location with its own `add_header` repeats one;
- no template sends `Content-Security-Policy-Report-Only`; the SPA images' own nginx sends no CSP;
- header names, directive names and keywords are compared case-insensitively, as browsers do (`'UNSAFE-INLINE'`
  counts as `'unsafe-inline'`); "policy" below means every `Content-Security-Policy` header, at server **and**
  location level;
- no policy allows `'unsafe-eval'`;
- no policy lets inline script run: `script-src`, `script-src-elem` and `script-src-attr` have no `'unsafe-inline'`.
  Each is read as the browser reads it: `script-src-elem` and `script-src-attr` fall back to `script-src`, then
  `default-src`; `script-src` falls back to `default-src`. Inline scripts go by hash. `'unsafe-inline'` in
  `style-src` is allowed (below);
- every policy has `object-src 'none'`, `base-uri 'self'` or `'none'`, and `frame-ancestors 'self'` or `'none'`.
  A location with its own `add_header` sends its policy **instead of** the server's (nginx does not inherit
  `add_header` into it), so a location policy must meet the same rules. One exception, matched by exact name:
  api.conf `location /protected-media/` needs only a `frame-ancestors` directive, which names the web hosts
  (below); the same location in another template gets no exception;
- no `set $csp_* "…"` value contains `;` (it would add a directive to the policy);
- CSP must be set with `add_header` at server or location level: an `if (…) { }` block, or a `more_set_headers` /
  `more_clear_headers` directive (headers-more module), that mentions `Content-Security-Policy` (any case) is an
  error. The checks above read only those `add_header` lines, so a policy set any other way would go unchecked;
- the `'sha256-…'` sources of the student/staff policies are exactly the hashes of the inline scripts in
  `frontend/index.html` / `dashboard/index.html`;
- `$csp_errors` is set to `""` and used in `connect-src` only;
- the VStream slots are set to `""` and used in one directive only: `$csp_player` in `frame-src` (student and
  staff), `$csp_upload` in `connect-src` (staff).

The templates are bootstrap-only (SERVER_CONTRACT.md §8.1): a live site keeps whatever its site file sends until a
human changes it. A live site goes to the enforcing header **only after** it ran the same policy as
`-Report-Only` with a clean console (Rolling it out, below). A missed source breaks that part of the page.

There is no `report-uri`/`report-to` endpoint on purpose. A report carries the blocked URL, and for media that URL
can be a signed link with its token. Server logs must not collect those. Read violations in the browser (below).

## The policies

Per-server values come from `set` lines at the top of each site's server block. They are replaced at bootstrap like
the other placeholders (`example.com`). The repo never names a client.

| Variable | Value |
| --- | --- |
| `$csp_api` | the API origin, `https://api.<domain>` (same as `PUBLIC_API_URL` and the web images' `io.edtech.api-origin` label) |
| `$csp_errors` | the browser error-reporting origin. **Empty** unless the client's `clients/<slug>/build.json` has an `errorReportingDsn`; then that DSN's origin only (scheme, host, port: `https://errors.<domain>`, no key, no path). Used in `connect-src` only. The templates keep it `""`; `scripts/check-nginx-csp.py` fails if a template sets a value or uses it in another directive ([ERROR_MONITORING.md](ERROR_MONITORING.md)) |
| `$csp_media` | extra media origins, space-separated. **Empty** with `MEDIA_BACKEND=local` (media come through the API host). With `MEDIA_BACKEND=s3`: the https origin of the private bucket or CloudFront (`AWS_CLOUDFRONT_DOMAIN`) and of the public bucket. Cloudflare R2 (S3-compatible, also `MEDIA_BACKEND=s3`) fits the same slot: its public/custom domain or `https://<account>.r2.cloudflarestorage.com`, one origin per entry, no path. An external lecture whose URL is an HLS playlist (`.m3u8`, a video provider's stream) plays through hls.js (also on desktop Safari, which used to play it natively), which requests the playlist, keys and segments with XHR/fetch (`connect-src`) and plays them through `blob:` (`media-src`): add the provider's CDN origin(s) here, the same slot covers both. The provider must also allow CORS from the student site's origin (`Access-Control-Allow-Origin`) and serve https only (an `http:` playlist is blocked as mixed content) |
| `$csp_player` | the VStream player's https origin (student and staff sites, `frame-src`). **Empty** unless this client has the signed feature `vstream_video` ([VSTREAM_VIDEO.md](VSTREAM_VIDEO.md)). VStream's own examples use `https://app.v-stream.net`; take the origin of the player address the first real test returns. The player's own scripts and media load inside its frame, under VStream's policy |
| `$csp_upload` | VStream's upload (TUS) https origin (staff site only, `connect-src`). **Empty** unless `vstream_video` is on. VStream's own examples use `https://ingest.v-stream.net`; confirm it with the first real upload |

### Student site (`frontend.conf`)

| Directive | Sources | Why |
| --- | --- | --- |
| `default-src` | `'self'` | fallback for everything not listed |
| `script-src` | `'self'`, `'sha256-…'`, `https://www.youtube.com`, `https://s.ytimg.com` | the bundle; the inline theme script in `frontend/index.html` (by hash, never `'unsafe-inline'`); the YouTube iframe API (lecture player, `components/video/engines.ts`). Lecture video sources are YouTube and upload only; Vimeo is not allowed. No `'unsafe-eval'` |
| `style-src` | `'self'`, `'unsafe-inline'`, `https://fonts.googleapis.com` | the build injects `<style id="brand-tokens">`/`brand-theme`; React `style={…}`, GSAP and motion write inline styles; Google Fonts CSS (`brand.fonts.googleFontsHref` is limited to that host by `clients/vite-brand-plugin.ts`) |
| `font-src` | `'self'`, `data:`, `https://fonts.gstatic.com` | Google Fonts files, bundled fonts |
| `img-src` | `'self'`, `data:`, `blob:`, `https://placehold.co`, `$csp_api`, `$csp_media` | landing images, placeholder images on the default landing sections, course thumbnails and branding (API `/media/` or the public bucket), payment-proof preview (`blob:`), WebGL textures (`data:`) |
| `media-src` | `'self'`, `blob:`, `$csp_api`, `$csp_media` | hls.js plays through MediaSource (`blob:`); MP4 and signed media from the API or the bucket |
| `connect-src` | `'self'`, `$csp_api`, `$csp_media`, `$csp_errors`, `https://pagead2.googlesyndication.com` | the API (auth, `/api/client-config/`, tracking, HLS playlists, keys and segments); signed segments from the bucket; error reports, only when the client turned them on (`$csp_errors`, empty otherwise); the ad-blocker probe (`lib/contentProtection.ts`, `adScriptBlocked`: a no-cors HEAD to the AdSense script; a failed request means an ad blocker; nothing else requests this host). **The probe must stay allowed when enforcing**: a blocked probe would report every student as using an ad blocker |
| `worker-src` | `'self'`, `blob:` | hls.js starts its worker from a `blob:` URL |
| `frame-src` | `'self'`, `https://www.youtube-nocookie.com`, `https://www.youtube.com`, `$csp_api`, `$csp_media`, `$csp_player` | YouTube lectures; VStream lectures (empty unless on); signed PDFs shown in an `<iframe>` (`pages/dashboard/DocumentPage.tsx`) |
| `object-src` | `'none'` | no plugins |
| `base-uri` | `'self'` | no `<base>` hijack |
| `form-action` | `'self'` | forms post through JavaScript to the API |
| `frame-ancestors` | `'none'` | the site is never framed (clickjacking) |

### Staff dashboard (`dashboard.conf`)

Same shape, smaller: no inline script (no hash); `script-src` adds only the YouTube iframe API, and `frame-src` allows
`https://www.youtube.com` (lecture studio preview, `pages/studio/StudioPlayer.tsx`).
No ad probe and no placeholder images. `connect-src` includes `$csp_media` for uploads straight to storage, and
`$csp_errors` (empty unless error reporting is on) as on the student site. With `vstream_video`: `connect-src`
includes `$csp_upload` and `frame-src` includes `$csp_player` (the studio preview); both are empty otherwise.

### API (`api.conf`)

`default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self';
connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`

JSON needs nothing. `'self'` sources are only for the Django admin, which is served from the same host with its
`/static/` files. `location /protected-media/` (the X-Accel target for signed files) has its own `add_header`
lines. nginx does not inherit server-level `add_header` into such a location, so its own policy **replaces** the
server's there (it does not add to it): `frame-ancestors https://example.com https://www.example.com https://dashboard.example.com`. Signed PDFs are framed
by the student site, and only the web hosts may frame them.

## Rolling it out to a server

The templates are bootstrap-only (SERVER_CONTRACT.md §8.1). A live, Certbot-managed site file is never overwritten.
Per runbook §3.2 (TESTING_AND_DEPLOYMENT_GUIDE.md), for each of the three sites:

1. Copy the live site file to a staging file outside nginx's include paths.
2. Add the template's `set $csp_api …;`, `set $csp_media …;`, `set $csp_errors …;`, `set $csp_player …;` and, on the
   staff site, `set $csp_upload …;` (the per-server values above) and the `add_header
   Content-Security-Policy-Report-Only … always;` line into the **TLS** server block (the one Certbot gave
   `listen 443 ssl`). Repeat a policy in **every** location that has its own `add_header` (nginx does not inherit
   into those): on the API site at least `location /protected-media/`, with the line from the template.
3. Diff against the live file, copy back, then run the host nginx reload check.
4. Check: `curl -sI https://<domain>/ | grep -i content-security-policy` shows only the `-Report-Only` header.

Nothing a user sees changes. Report-only cannot block a load. For this step, take the template's policy value and
write the header name as `Content-Security-Policy-Report-Only`; the templates themselves now send the enforcing
name (Moving to enforcing, below).

## Reading violations

Open the browser DevTools console on the student site, the dashboard and the admin. Use a lecture (HLS, YouTube),
a PDF, the landing page, cart/checkout and payment proof. Each violation is one line:
`[Report Only] Refused to load … because it violates the following Content Security Policy directive: "…"`.
The Issues tab groups them. To collect them on a page, paste this in the console first:

```js
window.addEventListener('securitypolicyviolation', (e) =>
  console.table({ directive: e.effectiveDirective, blocked: e.blockedURI, source: e.sourceFile, line: e.lineNumber }))
```

Each legitimate violation means a missing source. Add it to the template (per-server values in `$csp_media` or a new
variable, never a client name), update this page, and let CI check it.

## Moving to enforcing

Only after a **clean report period**: at least two weeks on every live server, with every page above visited in
Chrome, Safari and Firefox, on phone and desktop, as student, parent and staff, and no unexplained violation. Then, per server:

1. Keep the exact report-only policy and add the same value as `Content-Security-Policy` next to it on **one**
   site, the dashboard first (staff only). Watch for a week.
2. Then the API, then the student site last, outside exam periods.
3. The templates and `scripts/check-nginx-csp.py` already enforce (SEC-5). A server **bootstrapped** from them
   starts enforcing at once, so check a new server's pages before handing it over.

Rollback: delete the enforcing line and reload nginx. The report-only line stays.

## Turning on VStream

The slots are filled by hand in the live site files, like `$csp_media`; nothing in the images or in
`server-sites.sh` sets them. A site file made before these slots existed needs the `set` lines and the variables in
`frame-src` / `connect-src` from the current template. In the TLS server block:

- student site: `set $csp_player "https://<player host>";`
- staff site: the same `$csp_player`, and `set $csp_upload "https://<upload host>";`

One https origin each, no path or wildcard (check as for `$csp_errors`, below), then the reload check. Turning the
feature off: back to `""`.

## Turning on browser error reporting

Off by default: `$csp_errors` is `""`, so no reporting host is allowed. When a client's `build.json` gets an
`errorReportingDsn` (ERROR_MONITORING.md), deploy its rebuilt images and, in the same change, set
`set $csp_errors "https://<the DSN's host>";` in the live student and staff site files (the TLS server block), then
the reload check. Only that origin, only `connect-src`. The value must match `^https://[a-z0-9.-]+(:[0-9]+)?$`
(one origin; no path, key, wildcard or quote): check it with
`printf '%s\n' "$value" | grep -Eqx 'https://[a-z0-9.-]+(:[0-9]+)?' && echo ok` before the reload. A wrong value
either blocks the reports or, worse, widens `connect-src`. If the images go out first, the page still works and the
browser blocks the reports (a CSP violation in the console); if the CSP goes out first, nothing changes until the
images do. Turning it off: images without the DSN, then `$csp_errors` back to `""`.

Things to re-check before enforcing:

- The inline theme script hash. CI already ties it to `frontend/index.html`: `scripts/check-nginx-csp.py` (job "nginx templates") and `scripts/tests/test_nginx_csp.py` (job "release guards") recompute the sha256 of every inline `<script>` in both `index.html` files and fail unless each policy lists exactly those hashes.
- `'unsafe-inline'` in `style-src` stays. Inline styles are everywhere (brand tokens, React, animation libraries).
  Removing it would need nonces in the build.
- The ad-blocker probe origin in `connect-src`.
- Client landing effects (WebGL, canvas) that load anything remote. The standing rule (CLAUDE.md) already wraps
  them in error boundaries, so a blocked load hides one effect and never blanks the page.
