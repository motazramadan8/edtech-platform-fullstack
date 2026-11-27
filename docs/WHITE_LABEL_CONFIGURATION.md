# White-Label Configuration

Target model: **one separate deployment per client** (not multi-tenant). A new client is configured by
files + environment variables; core LMS code is not edited. Captain English is the default client and its
branding and behaviour are unchanged.

## 1. Where configuration lives

| Layer | Location | Secret? | Applied |
|---|---|---|---|
| Frontend brand (names, contact, logos, colours, fonts, meta, copy, feature toggles) | `clients/<slug>/brand.ts` (typed by `clients/brand.types.ts`) | **No** — bundled into public JS | build time, `VITE_CLIENT=<slug>` |
| Client landing page | `clients/<slug>/Landing.tsx` | No | build time (`@client/Landing`) |
| Static assets (logos, favicon, photos) | `frontend/public/` + `dashboard/public/` (paths referenced from `brand.ts`) | No | build time |
| HTML title / description / `lang` / colour tokens | injected by `clients/vite-brand-plugin.ts` | No | build time |
| Backend business settings (brand name for messages, legal name, currency, phone country, feature flags, upload limits) | `backend/.env.prod` → `settings.CLIENT` | No | runtime |
| Domains, DB, secrets, storage credentials | `.env`, `backend/.env.prod` | **Yes** | runtime / build args |
| Lookup data (education systems, grades labels, governorates, nationalities, contact slots, English levels) | DB, editable in dashboard *Settings* | No | runtime |

`GET /api/client-config/` exposes the non-secret backend client settings (slug, names, currency, features).

## 2. Creating client #2

```bash
cp -r clients/_template clients/acme-academy
$EDITOR clients/acme-academy/brand.ts         # slug, names, contact, colours, assets, meta, copy
# optional: bespoke landing → edit clients/acme-academy/Landing.tsx (template is generic & config-driven)
# assets: add logos to frontend/public/clients/acme/… and dashboard/public/… and reference them in brand.ts
```

Server `.env`: `CLIENT_SLUG=acme-academy`, `PUBLIC_API_URL=https://api.acme.example`.
`backend/.env.prod`: `CLIENT_*`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`.
Runtime config file (`client-config.json`, feature flags + non-secret settings): see `docs/FEATURE_FLAGS.md`.
Nginx: copy `deploy/nginx/*.conf`, replace `example.com` and `/opt/lms`.
Data: `python manage.py seed_choices` (then adjust lookups in the dashboard), create the superuser.

CI builds the `_template` client on every push to prove a second client compiles without code changes.

## 3. Colour tokens

`brand.colors.{primary, secondary, accent, cta}` are injected as
`html:root{--color-atlantic; --color-astral; --color-gold; --brand-*}` — the Tailwind v4 theme variables
that the components already use (`bg-atlantic`, `text-gold`, …). Token names are historical (Captain
English palette); they are now *roles* (primary/secondary/accent), not brand-specific colours.

## 4. What is configurable vs. client-specific code

| Configurable now | Still code (documented limitation) |
|---|---|
| Brand name/wordmark, legal name, contact, logos, favicon, title/description, colours, `lang` | ~130 hard-coded hex colours inside components (mostly landing + dashboard inline styles) — consolidate into tokens gradually |
| Landing page selection (`Landing.tsx` per client; generic template provided) | Captain English landing components remain under `frontend/src/components/landing/` (client-specific by nature) |
| Backend: currency, phone country (EG normalization/validation), features, upload limits | Egypt-specific registration fields (3 student tracks, national ID/birth certificate, nationality string `'مصرية'` via `LOCAL_NATIONALITY_NAME`) |
| Registration tracks: flags `registration_track_school/_ig/_adult` (backend 404 + register UI), see `docs/FEATURE_FLAGS.md` | |
| Lookups & grades labels in DB | Academic grade *values* `1/2/3` are model choices (adding e.g. "graduate" is a code + migration change) |
| | Arabic UI strings in the student app (no i18n framework) |
| | Email/notification templates — no email/SMS system exists yet |

Not implemented on purpose: making every behaviour configurable, runtime theme editors, multi-tenant
tenant tables (see the due-diligence report §12 for the SaaS path).

## 5. Secrets rule

Anything under `clients/` and any `VITE_*` variable is public. Payment keys, storage credentials and
SECRET_KEY belong only in `backend/.env.prod` (or a secrets manager).
