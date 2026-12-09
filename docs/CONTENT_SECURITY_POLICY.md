# Content-Security-Policy (enforcing)

Status: **enforcing in the templates**. The host nginx templates (`deploy/nginx/frontend.conf`, `dashboard.conf`,
`api.conf`) send the enforcing `Content-Security-Policy` header: a browser **blocks** every load the policy does not
allow. No template sends `Content-Security-Policy-Report-Only` any more; CI fails if one does, or if a site server
block or a location with its own `add_header` lacks the enforcing header (`scripts/check-nginx-csp.py`,
`scripts/check-nginx-templates.sh`).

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
| `$csp_media` | extra media origins, space-separated. **Empty** with `MEDIA_BACKEND=local` (media come through the API host). With `MEDIA_BACKEND=s3`: the https origin of the private bucket or CloudFront (`AWS_CLOUDFRONT_DOMAIN`) and of the public bucket. With `MEDIA_BACKEND=r2`: **must** be set, to the origin of the presigned URLs (`https://<account>.r2.cloudflarestorage.com` with `R2_ADDRESSING_STYLE=path`, the default; `https://<private-bucket>.<account>.r2.cloudflarestorage.com` with `virtual`; the jurisdiction host if `R2_ENDPOINT_URL` names one) plus `https://<R2_PUBLIC_DOMAIN>` when a public bucket is used. One origin per entry, no path. The slot sits in `img-src`, `media-src`, `connect-src` (hls.js fetches segments) and `frame-src` (signed PDFs in an `<iframe>`); `scripts/check-nginx-csp.py` fails if a template drops it from one of them. Runbook: MEDIA_STORAGE_ARCHITECTURE.md §6 |

### Student site (`frontend.conf`)

| Directive | Sources | Why |
| --- | --- | --- |
| `default-src` | `'self'` | fallback for everything not listed |
| `script-src` | `'self'`, `'sha256-…'`, `https://www.youtube.com`, `https://s.ytimg.com` | the bundle; the inline theme script in `frontend/index.html` (by hash, never `'unsafe-inline'`); the YouTube iframe API (lecture player, `components/video/engines.ts`). Lecture video sources are YouTube and upload only; Vimeo is not allowed. No `'unsafe-eval'` |
| `style-src` | `'self'`, `'unsafe-inline'`, `https://fonts.googleapis.com` | the build injects `<style id="brand-tokens">`/`brand-theme`; React `style={…}`, GSAP and motion write inline styles; Google Fonts CSS (`brand.fonts.googleFontsHref` is limited to that host by `clients/vite-brand-plugin.ts`) |
| `font-src` | `'self'`, `data:`, `https://fonts.gstatic.com` | Google Fonts files, bundled fonts |
| `img-src` | `'self'`, `data:`, `blob:`, `https://placehold.co`, `$csp_api`, `$csp_media` | landing images, placeholder images on the default landing sections, course thumbnails and branding (API `/media/` or the public bucket), payment-proof preview (`blob:`), WebGL textures (`data:`) |
| `media-src` | `'self'`, `blob:`, `$csp_api`, `$csp_media` | hls.js plays through MediaSource (`blob:`); MP4 and signed media from the API or the bucket |
| `connect-src` | `'self'`, `$csp_api`, `$csp_media`, `https://pagead2.googlesyndication.com` | the API (auth, `/api/client-config/`, tracking, HLS playlists, keys and segments); signed segments from the bucket; the ad-blocker probe (`lib/contentProtection.ts`, `adScriptBlocked`: a no-cors HEAD to the AdSense script; a failed request means an ad blocker; nothing else requests this host). **The probe must stay allowed when enforcing**: a blocked probe would report every student as using an ad blocker |
| `worker-src` | `'self'`, `blob:` | hls.js starts its worker from a `blob:` URL |
| `frame-src` | `'self'`, `https://www.youtube-nocookie.com`, `https://www.youtube.com`, `$csp_api`, `$csp_media` | YouTube lectures; signed PDFs shown in an `<iframe>` (`pages/dashboard/DocumentPage.tsx`) |
| `object-src` | `'none'` | no plugins |
| `base-uri` | `'self'` | no `<base>` hijack |
| `form-action` | `'self'` | forms post through JavaScript to the API |
| `frame-ancestors` | `'none'` | the site is never framed (clickjacking) |

### Staff dashboard (`dashboard.conf`)

Same shape, smaller: no inline script (no hash); `script-src` adds only the YouTube iframe API, and `frame-src` allows
`https://www.youtube.com` (lecture studio preview, `pages/studio/StudioPlayer.tsx`).
No ad probe and no placeholder images. `connect-src` includes `$csp_media` for uploads straight to storage.

### API (`api.conf`)

`default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self';
connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`

JSON needs nothing. `'self'` sources are only for the Django admin, which is served from the same host with its
`/static/` files. `location /protected-media/` (the X-Accel target for signed files) has its own `add_header`
lines. nginx does not inherit server-level `add_header` into such a location, so it repeats a policy:
`frame-ancestors https://example.com https://www.example.com https://dashboard.example.com`. Signed PDFs are framed
by the student site, and only the web hosts may frame them.

## Rolling it out to a server

The templates are bootstrap-only (SERVER_CONTRACT.md §8.1). A live, Certbot-managed site file is never overwritten.
Per runbook §3.2 (TESTING_AND_DEPLOYMENT_GUIDE.md), for each of the three sites:

1. Copy the live site file to a staging file outside nginx's include paths.
2. Add the template's `set $csp_api …;`, `set $csp_media …;` (the per-server values above) and the `add_header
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

Things to re-check before enforcing:

- The inline theme script hash. CI already ties it to `frontend/index.html`: `scripts/check-nginx-csp.py` (job "nginx templates") and `scripts/tests/test_nginx_csp.py` (job "release guards") recompute the sha256 of every inline `<script>` in both `index.html` files and fail unless each policy lists exactly those hashes.
- `'unsafe-inline'` in `style-src` stays. Inline styles are everywhere (brand tokens, React, animation libraries).
  Removing it would need nonces in the build.
- The ad-blocker probe origin in `connect-src`.
- Client landing effects (WebGL, canvas) that load anything remote. The standing rule (CLAUDE.md) already wraps
  them in error boundaries, so a blocked load hides one effect and never blanks the page.
