# SEC-6: refresh tokens in httpOnly cookies

Status: **design + phase 1 (backend, off by default)**. Source: `docs/SECURITY_REMEDIATION_REPORT.md` risk 2;
wt SECURITY_STATUS row 2 ("student refresh token and BOTH staff tokens are in localStorage").

## 1. Problem

Both apps keep the refresh token (30 days, rotating, blacklisted on rotation and logout) in `localStorage`; the staff
app keeps its access token there too. Any script that runs on the site (an XSS, a compromised dependency) can read
them and use the account from elsewhere for 30 days. The enforcing CSP (SEC-5) narrows script injection; this
removes the long-lived secret from script reach entirely.

## 2. Target

| Token | Where | Lifetime | Script can read |
| --- | --- | --- | --- |
| access | memory (Redux) in both apps | 30 min | yes (unavoidable for `Authorization: Bearer`) |
| refresh | `HttpOnly; Secure; SameSite=Strict` cookie on the **API host**, `Path=/api/auth/` | 30 days, rotating | **no** |

After a page reload the app has no access token; its first 401 (or its start-up) calls `POST /api/auth/token/refresh/`
with `credentials: 'include'`, the browser attaches the cookie, the API answers a new access token and rotates the
cookie. Nothing secret is ever in `localStorage`.

### 2.1 One cookie per app

The student site and the staff dashboard call the same API host, so a host-only cookie would be shared by both. Each
app names itself in a header, `X-Auth-App: student` or `X-Auth-App: staff`, on login, refresh and logout; the API
uses the cookie `edtech_rt_student` or `edtech_rt_staff`. A student and a staff session in the same browser stay
separate, as they are today with per-origin `localStorage`.

### 2.2 CSRF

The cookie is sent only to `/api/auth/*` (Path) and only on same-site requests (`SameSite=Strict`; `example.com`,
`dashboard.example.com` and `api.example.com` are one site). In addition, in cookie mode:

- the request must carry `X-Auth-App` (a non-simple header: a cross-origin request needs a CORS preflight, which only
  `CORS_ALLOWED_ORIGINS` passes);
- **each app only from its own origin.** The request must carry an `Origin` header (browsers send one on these
  cross-origin POSTs; a missing or `null` Origin is refused, 403), and it must be one of that app's origins:
  `AUTH_COOKIE_STUDENT_ORIGINS` for `X-Auth-App: student`, `AUTH_COOKIE_STAFF_ORIGINS` for `staff`. The web hosts
  are subdomains of one site, so `SameSite=Strict` does not separate them: without this, a script injected on the
  student site could refresh with `X-Auth-App: staff` and read a staff access token. Login, refresh,
  change-password and logout all check it (login before the password check). Requests without `X-Auth-App` (old
  builds) are not checked and keep the body token.
- **credentials only on `/api/auth/`.** `CORS_ALLOW_CREDENTIALS` is global in django-cors-headers, and
  `CORS_URLS_REGEX` would turn off all CORS elsewhere, so `accounts/middleware.py` (installed only in cookie mode)
  removes `Access-Control-Allow-Credentials` from every response outside `/api/auth/`: the Django admin's
  `sessionid` and the rest of the API are never readable with credentials cross-origin. Plain CORS is unchanged.

Startup refuses cookie mode (`ImproperlyConfigured`, `project/auth_cookie.py`) unless `CORS_ALLOWED_ORIGINS` is
explicit, each app has at least one origin, every app origin is a bare origin listed in `CORS_ALLOWED_ORIGINS` and is
https (unless DEBUG), and no origin serves both apps.

What a forged request could do even so: refresh (the attacker cannot read the response) or log the user out
(nuisance). Login sets the cookie only after a correct password.

### 2.3 Server switch and transition

`AUTH_REFRESH_COOKIE` (env, default `False`). Off: nothing changes (no cookie is set or read; the body token works as
today). On:

- login and refresh **also** set the cookie for the app named in `X-Auth-App`, and leave `refresh` **out of the body**
  for such a request (`"refresh_in_cookie": true` instead). A request without `X-Auth-App` (an old app build still
  in a browser tab) gets the body token exactly as today, so a deploy never logs anyone out.
- refresh and logout accept the token from the body (old builds) **or** from the app's cookie; logout clears the
  cookie.
- `CORS_ALLOW_CREDENTIALS = True` (needed for `credentials: 'include'`), only with an explicit
  `CORS_ALLOWED_ORIGINS` (never with `CORS_ALLOW_ALL_ORIGINS`), and effective on `/api/auth/` only (§2.2).
- logout revokes the cookie's token and, when the request also sends one, the body token.

Before login an app must know whether to send `credentials: 'include'`: a credentialed cross-origin request to a
server that does not allow credentials fails in the browser. So `GET /api/client-config/` (already read by the
login pages for their flags) carries `"auth_refresh_cookie": true` **only while the switch is on**; off, the key is
absent and the response is exactly as before.

The frontends (phase 2) follow the server's answer: `refresh_in_cookie` → keep no refresh token, remember only the
non-secret marker `authSession=cookie` in `localStorage` (the "signed in" hint the guards read today from the
presence of `refreshToken`), and send `credentials: 'include'` + `X-Auth-App` to `/api/auth/*`. Without it they
behave as today. So the server switch alone decides, per server, and can be turned back off.

## 3. Phases

1. **Backend** (this PR): the switch, cookie set/read/clear on login/refresh/logout, CSRF checks, settings guard,
   tests. Off by default: identical behaviour (tests prove the off path unchanged).
2. **Frontends**: both apps send `X-Auth-App` and `credentials: 'include'` on `/api/auth/*`; a `hasSession()` helper
   replaces every `localStorage.getItem('refreshToken')` presence check; staff access token moves to memory; the
   marker replaces the stored token when the server answers `refresh_in_cookie`. Tests for both modes.
3. **Rollout (owner)**: deploy both phases with the switch off; turn it on for a staging server, check login, reload,
   idle 30+ minutes, logout, two apps in one browser, then the client servers. Existing sessions keep working
   (their body tokens are accepted) until they next log in.

### 3.1 Rolling back

Set `AUTH_REFRESH_COOKIE=False` and restart the API. Nothing else is needed: client-config stops sending
`auth_refresh_cookie`, the apps go back to the body token, and the server stops reading the cookies. Cost: a browser
that signed in while cookie mode was on holds no body token, so its next refresh fails and that user **signs in once
more**. Sessions from before cookie mode, or from old builds, are not affected. The leftover cookies expire on their
own (30 days) and are never read while the switch is off.

## 4. Not changed

Access-token lifetime, rotation and blacklisting; the parent login (C-1); the API's other endpoints (they keep
`Authorization: Bearer`, no cookie, so no CSRF surface).
