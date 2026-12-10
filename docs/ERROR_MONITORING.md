# Error monitoring

Status: **off everywhere by default.** The backend and both web apps can report errors to a Sentry-protocol
server. None does until a DSN is configured; without a DSN nothing is sent anywhere. The server is a self-hosted
GlitchTip on the panel host (owner decision, Supervisor 21:25: no data to third parties).

## What is sent, and what is never sent

| | Backend (`backend/core/error_tracking.py`) | Student and staff apps (`<app>/src/lib/errorReporting/`) |
| --- | --- | --- |
| Sent | the error (type, message, stack), the request method and URL **path** with its tokens redacted (same rules as the browser), the logger name, runtime and OS names and versions, trace ids; breadcrumbs with their message and only `url`, `method`, `status_code` as data | the error (type, message, stack with script paths), the page URL **path**, a short trail of breadcrumbs: page changes (paths), API calls (method, path, status), `console.error` lines (their text, with its URLs scrubbed and its e-mail addresses and phone-like numbers redacted, as for every other text below); the React component stack of an error a boundary caught |
| Release / environment | `APP_VERSION` (the image's version) / `SENTRY_ENVIRONMENT` (default: the client slug) | the platform version the image was built for / the client slug |
| Never sent | the user, IP address, cookies, headers, request bodies, query strings, local variables; `user:password@` in URLs, tokens in URL paths, e-mail addresses and phone numbers (in the request URL, the transaction name, breadcrumbs, the message, log lines, exception values and span descriptions); `extra` (`django.security.*` log lines put the raw request there, query string included), `tags`, `modules`, `server_name`, every context but runtime/os names and trace ids, breadcrumb data other than `url`/`method`/`status_code` (so `http.query`, `http.fragment`), span data and tags, log format arguments | the user, cookies, request or response headers and bodies, `user:password@` in URLs, query strings and fragments, **tokens in URL paths** (the HLS playback token in `/api/courses/hls/<token>/…`, the signed-file token in `/api/media/f/<token>/`, and any path segment that looks like a token: 24+ base64url characters, a `:` or `%3A` as in Django-signed values, or a JWT-like `a.b.c`; each becomes `[redacted]`), all of these from the page URL, every breadcrumb URL, stack frame paths and URLs inside messages; `extra` data (a rejected plain object such as RTK's `{status, data}` would otherwise carry the response body), tags, every context but the React component stack; DOM breadcrumbs (clicks and typing: a selector can carry an `aria-label`, `alt` or `title` with a name); console output other than errors, and never the arguments of `console.error`; e-mail addresses and phone numbers in any text; local variables, source lines |
| Not used | | session tracking, performance tracing (`tracesSampleRate: 0`), Session Replay, user feedback, client reports |

The browser rules live in `src/lib/errorReporting/scrub.ts` (the same file in `frontend/` and `dashboard/`) and
are unit-tested there (`scrub.test.ts`, `index.test.ts`; `sentry.test.ts` runs the real SDK with an in-memory
transport and checks the envelopes). The SDK runs with `defaultIntegrations: false` and only the integrations
listed in `sentry.ts`; `dataCollection` turns off the SDK's own collection of users, cookies, headers, bodies,
query strings and variables; then `beforeBreadcrumb` applies the rules above to every breadcrumb, and `beforeSend`
rebuilds every event from an allowlist of fields (`event_id`, `timestamp`, `level`, `platform`, `release`,
`environment`, `dist`, `sdk`, `type`, `message`, `exception`, `breadcrumbs`, the scrubbed page URL as `request`,
`contexts.react.componentStack`).

**Text** (error messages, log lines, `console.error` lines, breadcrumb messages, span descriptions), on both
sides: cut to 8 KB (8192 characters, then ` [truncated]`), every URL in it scrubbed as above (query string,
fragment and path tokens; the `user:password@` of `https://u:pw@host/…`, `redis://:secret@redis:6379/0` or
`postgres://app:secret@db/x` is dropped, the scheme and host kept), e-mail addresses and phone-like numbers replaced
by `[redacted]`. The userinfo is found from the `://` to the next `@` (in text: within 256 characters on the same
line, and not past `) ` or `, `, which end a URL in prose: `GET https://x.com) failed for a@b.com` keeps its host),
so a password holding `; , ( ) '`, a space, `/`, `?` or `#` goes too. Every further `@` before the first `/ ? #` or
space belongs to the password too (`https://u:p@ss@host/a` becomes `https://host/a`). What lies before the `@` is
kept only when its start reads as a host, or a host and a real port, followed by `/ ? #` or a space (the `@` is then
in a path, a query or later text: `/users/@me`, `?mail=a@b`, `... failed for bob@x`). A real port is 1-5 digits after
a non-empty host, followed by a space, or by `/ ? #` with a space before the `@`; so `app:/abc@db`, `app: abc@db`,
`u:1234/5@h`, `:1234 5678@r` and `:123/abc@redis` are all dropped as userinfo. **The choice where the two meet:** a
possible password wins over a path `@`, so an `@` in the path or query of a URL **with a port**, with no space
before it, reads as the end of a password (`https://localhost:8000/x@y` and `https://[::1]:80/x@y` become
`https://y`); a URL without a port keeps it (`https://site.example/users/@me`). Residuals: a password of 1-5 digits
followed by a space after a non-empty user (`u:1234 5678@h`, the shape of `localhost:8000 failed for bob@x`), and in
text a password holding `) ` or `, `, are kept. A phone-like number is nine or more digits, optionally after `+`, separated by single spaces,
hyphens or dots, or with a parenthesised leading group of 2-4 digits (`01012345678`, `+20 101 234 5678`,
`010-1234-5678`, `010.1234.5678`, `(010) 1234 5678`); a digit is ASCII `0-9`, Arabic-Indic `٠-٩` or Extended
Arabic-Indic `۰-۹`, the same set on both sides and nothing else (`٠١٠١٢٣٤٥٦٧٨` is redacted). A date such as
2026-12-09 (eight digits) or a date and hour (`2026-12-09 10:30:00`) is kept, and so is a UUID, whole or cut to
its last two groups (`a716-446655440000`), an IPv4 address (`192.168.100.200`) and a dotted run that is not
phone-shaped (`10.0.19045.3803`, `3.14159265358`; phone-shaped: 1-4 digits, then 2-3 groups of 2-4). A run that
starts with `0` and another digit, or with `+20`, and holds ten or more digits is a phone whatever its dots
(`010.12345678`, `010.123.456.78`): an IPv4 address has at most twelve digits and no leading `0`, so
`192.168.100.200` and `0.1234567890` stay.
Everything else in the text is sent as written: code that puts other personal data (a name, an address) into an
error message or a `console.error` call sends it. The patterns are bounded (no quadratic backtracking; 100 KB of hostile text is
handled well under 0.5 s, tested), because `before_send` runs on the request thread.

The backend's `scrub()` (`backend/core/error_tracking.py`, tested in `core/tests_error_tracking.py`) rebuilds
every event from an allowlist like the browser's `scrubEvent`, with the same URL, token and text rules
(`scrub_url`, `scrub_text`). An error inside an HLS or signed-file view reports the route with `[redacted]` in place
of the token. Change `scrub.ts` and `error_tracking.py` together.

What a report still reveals: the receiving server sees the HTTP request that carries the report (the browser's IP
address and User-Agent), as any web server does. With GlitchTip on our own host it stays there; set the project
not to store IP addresses (Sentry: "Prevent Storing of IP Addresses"). The event itself carries no headers.

**When reporting is on, errors are reported from:** uncaught errors and unhandled promise rejections (both apps);
errors caught by the student app's `ErrorBoundary` (the landing sections; the fallback UI is unchanged); errors
caught by any React boundary in the staff app, including React Router's route error screen (`createRoot`
`onCaughtError`; they are still logged to the console).

## Off means absent

The browser DSN is baked in at build time (`VITE_SENTRY_DSN`). A build without one has no SDK in it: the check in
`src/lib/errorReporting/index.ts` is a constant false, the bundler drops the dynamic `import("./sentry")`, and no
`sentry-*.js` chunk is emitted (measured: the main bundle grows by under 40 bytes, the no-op calls). With a DSN the
SDK is a separate chunk of about 94 KB (32 KB gzipped) that loads after the first render; the main bundle grows by
under 400 bytes. CI checks it on every image: the "Error reporting only with a DSN" step of `client-images.yml`
(every pull request) and `_images.yml` (releases) fails if a web root built without a DSN contains the SDK, or
one built with a DSN lacks its chunk.

## Turning it on for one client

1. **Server.** A GlitchTip (or Sentry) project per client for the web apps (one DSN: both apps of a client
   share `errorReportingDsn`; the events' URLs tell them apart) and one for the backend. Use the **public** DSN
   `https://<public key>@<host>/<project id>`; a DSN with a secret (`key:secret@`) is refused by
   `scripts/release.py`.
2. **Backend.** `backend/.env.prod`: `SENTRY_DSN`, and optionally `SENTRY_ENVIRONMENT` (default: the client slug)
   and `SENTRY_TRACES_SAMPLE_RATE` (default `0`: no tracing, the owner's decision). Takes effect at the next container start.
3. **Web apps.** `clients/<slug>/build.json`: set `"errorReportingDsn"` (default `null`). `scripts/release.py`
   then passes it to both of that client's web images as the `VITE_SENTRY_DSN` build argument; a client whose
   field is `null` gets no argument at all, and its release plan is unchanged. Rebuild the client's images
   (**build-client**, docs/RELEASES.md) and deploy them. The DSN is public (it is in the JS bundle); it only lets
   a browser submit events to that project.
4. **CSP, in the same change as the deploy.** The student and staff sites enforce a Content-Security-Policy. On
   each of the two live site files set `$csp_errors` to the DSN's origin only (scheme, host and port: for
   `https://<key>@errors.example.com/3` it is `https://errors.example.com`), then the nginx reload check
   (docs/CONTENT_SECURITY_POLICY.md). The value must be exactly one origin, `https://<host>[:<port>]`: no path,
   no key, no wildcard, no quotes inside. Without it the browser blocks every report: the page works, nothing
   arrives.
5. **Check.** Trigger an error on a test account and confirm the event arrived with no query string, user or
   headers in it.

Turning it off: set the field back to `null` and rebuild (the next images ship no SDK), then empty `$csp_errors`.
Backend: empty `SENTRY_DSN`.

## Keys, by place

| Where | Key | Default |
| --- | --- | --- |
| `backend/.env.prod` | `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE` | empty (off), the client slug, `0` |
| `clients/<slug>/build.json` | `errorReportingDsn` | `null` (off) |
| web image build argument (set by `scripts/release.py`, never by hand) | `VITE_SENTRY_DSN` | absent (off) |
| host nginx, student and staff sites | `set $csp_errors "…";` | `""` |
