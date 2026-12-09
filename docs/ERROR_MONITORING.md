# Error monitoring

Status: **off everywhere by default.** The backend and both web apps can report errors to a Sentry-protocol
server (self-hosted GlitchTip, or Sentry). None does until a DSN is configured. No server has been chosen yet:
see the "Error monitoring (L7)" proposal. Without a DSN nothing is sent anywhere.

## What is sent, and what is never sent

| | Backend (`backend/core/error_tracking.py`) | Student and staff apps (`<app>/src/lib/errorReporting/`) |
| --- | --- | --- |
| Sent | the error (type, message, stack), the request method and URL **path** | the error (type, message, stack with script paths), the page URL **path**, a short trail of breadcrumbs: clicks (element selector only), page changes (paths), API calls (method, path, status), `console.error` lines |
| Release / environment | `APP_VERSION` (the image's version) / `SENTRY_ENVIRONMENT` (default: the client slug) | the platform version the image was built for / the client slug |
| Never sent | the user, IP address, cookies, headers, request bodies, query strings, local variables | the user, cookies, request or response headers and bodies, query strings and fragments (from the page URL, every breadcrumb URL, stack frame paths and URLs inside error messages), typed values (no input breadcrumbs; a click breadcrumb whose selector has a value is dropped), console output other than errors (and never the arguments of `console.error`), local variables, source lines |
| Not used | | session tracking, performance tracing (`tracesSampleRate: 0`), Session Replay, user feedback, client reports |

The browser rules live in `src/lib/errorReporting/scrub.ts` (the same file in `frontend/` and `dashboard/`) and
are unit-tested there (`scrub.test.ts`, `index.test.ts`). The SDK runs with `defaultIntegrations: false` and only
the integrations listed in `sentry.ts`; `dataCollection` turns off the SDK's own collection of users, cookies,
headers, bodies, query strings and variables; then `beforeSend` / `beforeBreadcrumb` apply the rules above to
every event and breadcrumb.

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
under 400 bytes.

## Turning it on for one client

1. **Server.** A GlitchTip (or Sentry) project per client and app: two DSNs for the web apps, one for the backend
   (or one shared web DSN if one project per client is enough). Use the **public** DSN
   `https://<public key>@<host>/<project id>`; a DSN with a secret (`key:secret@`) is refused by
   `scripts/release.py`.
2. **Backend.** `backend/.env.prod`: `SENTRY_DSN`, and optionally `SENTRY_ENVIRONMENT` (default: the client slug)
   and `SENTRY_TRACES_SAMPLE_RATE` (default `0.1`; `0` = no tracing). Takes effect at the next container start.
3. **Web apps.** `clients/<slug>/build.json`: set `"errorReportingDsn"` (default `null`). `scripts/release.py`
   then passes it to both of that client's web images as the `VITE_SENTRY_DSN` build argument; a client whose
   field is `null` gets no argument at all, and its release plan is unchanged. Rebuild the client's images
   (**build-client**, docs/RELEASES.md) and deploy them. The DSN is public (it is in the JS bundle); it only lets
   a browser submit events to that project.
4. **CSP, in the same change as the deploy.** The student and staff sites enforce a Content-Security-Policy. On
   each of the two live site files set `$csp_errors` to the DSN's origin only (scheme, host and port: for
   `https://<key>@errors.example.com/3` it is `https://errors.example.com`), then the nginx reload check
   (docs/CONTENT_SECURITY_POLICY.md). Without it the browser blocks every report: the page works, nothing arrives.
5. **Check.** Trigger an error on a test account and confirm the event arrived with no query string, user or
   headers in it.

Turning it off: set the field back to `null` and rebuild (the next images ship no SDK), then empty `$csp_errors`.
Backend: empty `SENTRY_DSN`.

## Keys, by place

| Where | Key | Default |
| --- | --- | --- |
| `backend/.env.prod` | `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE` | empty (off), the client slug, `0.1` |
| `clients/<slug>/build.json` | `errorReportingDsn` | `null` (off) |
| web image build argument (set by `scripts/release.py`, never by hand) | `VITE_SENTRY_DSN` | absent (off) |
| host nginx, student and staff sites | `set $csp_errors "…";` | `""` |
