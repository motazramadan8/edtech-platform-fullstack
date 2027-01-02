# White-Label Configuration

Target model: **one separate deployment per client** (not multi-tenant). A new client is configured by
files + environment variables; core LMS code is not edited. Captain English is the default client and its
branding and behaviour are unchanged.

## 1. Where configuration lives

| Layer | Location | Secret? | Applied |
|---|---|---|---|
| Frontend brand (names, contact, social links, support URL, logos, colours, fonts, currency, meta, copy) | `clients/<slug>/brand.ts` (typed by `clients/brand.types.ts`) | **No** — bundled into public JS | build time, `VITE_CLIENT=<slug>` |
| Client landing page | `clients/<slug>/Landing.tsx` | No | build time (`@client/Landing`) |
| Static assets (logos, favicon, photos, videos) | `clients/<slug>/public/student/` (student app) and `clients/<slug>/public/dashboard/` (staff dashboard), served from the site root; paths referenced from `brand.ts` | No | build time (only the selected client's folder is copied) |
| HTML title / description / `lang` / colour tokens / Google Fonts stylesheet | injected by `clients/vite-brand-plugin.ts` | No | build time |
| Backend business settings (brand name for messages, legal name, currency, phone country, feature flags, upload limits) | `backend/.env.prod` → `settings.CLIENT` | No | runtime |
| Domains, DB, secrets, storage credentials | `.env`, `backend/.env.prod` | **Yes** | runtime / build args |
| Lookup data (education systems, grades labels, governorates, nationalities, contact slots, English levels) | DB, editable in dashboard *Settings* | No | runtime |

`GET /api/client-config/` exposes the non-secret backend client settings (slug, names, currency, features).

## 2. Creating client #2

```bash
cp -r clients/_template clients/acme-academy
$EDITOR clients/acme-academy/brand.ts         # names, contact, social, supportUrl, colours, assets, fonts, currency, meta, copy
# optional: bespoke landing → edit clients/acme-academy/Landing.tsx (template is generic & config-driven)
# text: client-only strings in clients/acme-academy/i18n/{ar,en}.json (keep both files, `{}` if unused)
# assets: replace the placeholders in clients/acme-academy/public/student/ (logo.svg, logo-dark.svg,
#         iconmark.svg, favicon.svg) and public/dashboard/favicon.svg, then keep brand.ts `assets` in sync
```

The folder name supplies the client slug. The student app loads the optional `fonts.googleFontsHref` stylesheet from
`https://fonts.googleapis.com/` (placeholder `%BRAND_FONTS%` in `frontend/index.html`). The staff dashboard keeps its own
Alexandria/Marion fonts and does not load brand fonts. Student prices and payment instructions use
`currency.symbolAr` in Arabic and `currency.code` in English. Staff orders always use the code.

Legal pages show the configured `social`, `contact.whatsapp` and `supportUrl` links. The template and Mahmoud
landing footers show social links and WhatsApp. The student sidebar uses the support URL, falling back to WhatsApp.
Social and support URLs require HTTPS. WhatsApp accepts an optional leading plus followed by 8–20 digits or spaces.

**Legal pages.** `/terms`, `/privacy` and `/return-policy` are public in both shells (ui_v2 on or off), Arabic
(reference) and English. Each is a small Markdown file per language: the core's generic text in
`frontend/src/legal/templates/<page>.<ar|en>.md` (`page` = `terms`, `privacy`, `return-policy`), which never names a
client, or the client's own `clients/<slug>/legal/<page>.<ar|en>.md`, which replaces it for that page and language
only. Supported Markdown (`frontend/src/legal/document.ts`): `# title`, `## section`, paragraphs, `- ` lists,
`[text](/path)` links, and the placeholders `{{brandName}}`, `{{legalName}}`, `{{jurisdiction}}`, `{{email}}`,
`{{phone}}`, `{{address}}`, plus `{{contact}}` alone on a line for the contact list. The values come from
`brand.ts`: names and `contact`, and `legal: { jurisdiction, jurisdictionEn?, effectiveDate: "YYYY-MM" }` (shown as
"Last updated"; change it whenever a text changes). Every registration track ends with a required "I agree to the
Terms and the Privacy policy" checkbox (links open in a new tab); the API refuses a registration without
`accept_terms: true` and stores the time in `User.accepted_terms_at`. Client texts are not shared between clients
(the client isolation check fails on a file whose content belongs to another client).

**[to be reviewed by the owner]** The generic texts are a starting point, not legal advice, and no client has its
own text yet: every client shows the generic ones. Before a client goes live, the owner (with a lawyer) should
confirm or replace, per client:
- terms: the governing law (`legal.jurisdiction`, today Egypt for every client), the approval-before-activation
  and account-sharing rules, the limitation of liability, and that payment wording matches how the client is paid
  (no payment gateway is integrated yet: payments are confirmed from uploaded proof);
- privacy: the data list (registration fields, identity documents, learning data, payment proof, technical data),
  who sees it (staff, linked parents, hosting/storage providers), how long it is kept and how deletion works, the
  under-18 rule, and whether the client needs a named data-protection contact or a stricter law's wording;
- return policy: the 7-day window, the "not accessed" condition and the 3–5 / 7–14 working-day times;
- `legal.effectiveDate` once the final texts are in.

**Static assets.** Each client's files live in `clients/<slug>/public/student/` (student app) and
`clients/<slug>/public/dashboard/` (staff dashboard). Both Vite configs set `publicDir` to the selected client's
folder (`clientPublicDir()` in `clients/vite-brand-plugin.ts`), in dev and build, so a build only ever holds that
client's files, each served from the site root (`public/student/logo.svg` → `/logo.svg`). There is no shared
`frontend/public/` or `dashboard/public/`. The build fails if a path in `brand.assets` has no file (the dashboard
needs only `favicon`).

**WebGL / canvas effects in a client landing (standing rule).** Every effect that needs WebGL or a `<canvas>`
(Three.js, React Three Fiber, Spline, Matter.js, …) must be wrapped in an error boundary and skipped when WebGL is
unavailable (no context, GPU disabled, old or locked-down device), so a failed effect renders nothing instead of
taking the whole page down. Found 2026-11-27: in a browser without WebGL the Captain English landing threw
"Error creating WebGL context" in its Ballpit effect and the page went blank, since nothing catches render errors.
Not fixed there (that landing is expected to be replaced); every new or changed landing must follow the rule.

**Client text.** Strings only one client uses live in `clients/<slug>/i18n/{ar,en}.json` (Captain English: its
landing's `landing.*`); every client has both files (`{}` if empty). `frontend/src/i18n/resources.ts` merges them
over the shared `frontend/src/i18n/locales/` at build time (`@client` = the selected client). A client may add
keys but not replace a shared string (error at startup). Shared strings never name a brand: they take it from
`brand.ts` (interpolation), and `frontend/src/i18n/locales.test.ts` fails if a shared string contains one.

**CI (blocking, step "Client isolation"):** builds every client in both apps and runs
`scripts/check-client-isolation.mjs`. A build fails if it contains a file whose content (SHA-256) belongs to
another client, or another client's name from its `brand.ts` (display name, `legalName`, `legalNameEn`,
`copy.teamName`; case-insensitive, also as JS `\uXXXX` escapes). The step "Template build carries no
client's branding" is blocking too: `scripts/check-template-neutral.py` searches the template build for every real
client's names, slug, contact email and API domain, read from `clients/` (so the check itself names no client).

Release images: `clients/acme-academy/build.json` = `{"apiOrigin": "https://api.acme.example"}` (the API origin both SPAs
bake in; `null` until the client has a server, then its images are skipped by releases but still built
by the pull-request check `client-images.yml`). See docs/RELEASES.md. Its `"errorReportingDsn"` stays `null`
(browser error reporting off, no SDK in the build) unless the client's reporting is turned on
(docs/ERROR_MONITORING.md).
Server `.env`: `CLIENT_SLUG=acme-academy`, `PUBLIC_API_URL=https://api.acme.example` (same origin).
`backend/.env.prod`: `CLIENT_*`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`.
Runtime config file (`client-config.json`, feature flags + non-secret settings): see `docs/FEATURE_FLAGS.md`.
Nginx: copy `deploy/nginx/*.conf`, replace `example.com` and `/opt/lms`.
Data: `python manage.py seed_choices` (then adjust lookups in the dashboard), create the superuser.

CI builds the `_template` client on every push to prove a second client compiles without code changes.

## 2a. A client from the onboarding wizard (brand.json)

The control plane's onboarding wizard fills in the brand instead of a person hand-writing `brand.ts`:

- **`clients/brand.schema.json`** (`edtech-brand/1`): everything `BrandConfig` holds, plus `schema`, `slug` and
  `apiOrigin`. Public data only, plain text (no HTML, no `${`), https links, hex colours (`colors.theme` tokens are
  hex too; shadows keep their defaults), assets under `public/student/`.
- **`clients/landing.schema.json`** (`edtech-landing/1`): the standard landing's text, photo, colour roles and
  sections (pillars, checklist, cards, testimonials). Rendered by `clients/_standard-landing/`. `hero.layout` is `classic` (default; `words` + `pillars`) or `showcase` (bright hero: `overlayWord`, `chips[]` and `features[]` with an `icon` from the fixed set play/bolt/chart/target/layers/steps/book/check, optional `underline`, `pixelAccents`; `cta.navLabel` for the navbar button). The footer with the giant client name is part of the template for every client.
- **`clients/landing.editorial.schema.json`** (`edtech-landing-editorial/1`): the second shared landing. See "The
  editorial landing" below. The `template` field in `landing.json` picks the schema and the design.
- **`scripts/check-brand.py`** checks a folder against the schemas (it reads the schema files themselves, standard
  library only) and what a schema cannot: slug = folder, assets exist, `build.json` and the generated `brand.ts` agree
  with `brand.json`, unique section ids, at most 4 navbar links, and the landing palette's contrast (ink 7:1; body,
  brand text and text on the accent 4.5:1). CI runs it on every `clients/*/brand.json` and `clients/*/landing.json`.
- **`scripts/new_client.py <slug> --from <dir>`** writes `clients/<slug>/` from the wizard's `brand.json`,
  optional `landing.json` (either template) and `public/` files: `brand.ts` (the values written out: `vite.config.ts` loads it with
  Node's own loader, so it imports nothing at run time), `build.json`, `Landing.tsx`, the assets, `i18n/` from
  `_template` and a `GENERATED` marker. It checks everything before touching the folder and creates it by one rename.
  `--update` rewrites only a folder it made, keeping `i18n/` and `build.json`'s `errorReportingDsn`.
- Hand-made clients (`brand.ts` written by a person) keep building exactly as before until they are moved. Such a client
  may still use a shared landing: its `landing.json` is checked without a `brand.json`.

A wizard-made client's `public/` holds **only** the files `brand.json` and `landing.json` name (no robots.txt, web
manifest or extra images): everything there is served from the app's own origin, so an upload must never be a page
or a script. SVGs are parsed and must use SVG elements only (no script, foreignObject or event handler; links and
`url()` only to `#id`; a base64 png/jpeg/webp only inside `<image>`); raster files must be what their name says. Export logos as plain SVG (Inkscape "Plain SVG", Illustrator "Export As SVG"): editor metadata such as `sodipodi:namedview` is refused. A
hand-made client moved onto `brand.json` (no `GENERATED`) keeps its own committed files.

The files `landing.json` names are:
- the hero photo (`hero.portrait.src` and `fallback`);
- one optional photo per levels card (`sections[i].items[j].image`, for example `/levels/first-year.webp` under `public/student/`).

A levels card without `image` shows the brand-colour placeholder, so the wizard can add the photos later with an
edit (`--update`). Two cards may name the same file. Each photo is checked like any other upload: it must exist
and be what its name says.

### The editorial landing (`template: "editorial/1"`)

`clients/_editorial-landing/` is a portrait-led page with a pixel headline, a crossing marquee and scroll-driven motion.
A client uses it with a `landing.json` and a one-line `Landing.tsx` that renders `EditorialLanding`. It holds no client's
name, text or colour. The made-up client in `scripts/tests/brand/editorial/landing.json` is a working example.

| In `landing.json` | What it does |
|---|---|
| `language` | `en` or `ar`: the page is always in that language. `follow`: the language the visitor uses in the app. |
| every text | `{ "en": "...", "ar": "..." }`. The languages the page can show are required. Plain text, never HTML. |
| `palette.light` | Ten required colours. The other shades are optional; one that is left out is mixed from the ten. The page is light in both app themes. |
| `mark` | The letter mark as SVG path data, drawn in the intro. Left out: the brand's `iconmark` is used and the intro shows the name only. |
| `art` | `london`: line art behind two sections. Left out: none. |
| `cta`, `hero` | Required: the main button; title, lead, photo and optional words and headline. |
| `pillars`, `marquee`, `learn`, `chapter`, `testimonials`, `finale`, `footer` | Optional. A part that is left out is not shown, and neither is its menu link (`nav`). |

- **Not in the file:** names, fonts, contact details (they come from the brand) and payment numbers. The checker and the
  page's parser refuse an e-mail, a web address or a long number in any text.
- **Fixed words** such as "Log in" and the names of the legal pages belong to the template, in both languages.
- **Fonts:** the design uses Inter, Source Serif 4 and Silkscreen, so name them in the brand's `googleFontsHref`. An Arabic
  page is set in the brand's own fonts.
- **Reviews** must be real and consented, and a rating must be a measured figure. Without them, leave `testimonials` out.

To change a generated client, edit its `brand.json` (or the wizard's copy) and run `--update`; never edit its
`brand.ts` (CI refuses one that differs from `brand.json`).

The control panel's "Edit brand" (W-2) uses `scripts/brand-apply.py <slug> --base <main tip>`. It runs in a checkout of this repository and reads the request JSON on stdin:
- the edited `brand.json` object;
- only the new or replaced uploads, as base64.

Its output is the exact list of files to add, modify or delete under `clients/<slug>/`. The panel commits that as one commit on `panel/brand-<slug>-<n>`, and the onboarding guard (`check-onboard-pr.py`, EDIT kind) accepts it, because both run the same `generate()`.

It refuses before any push what the guard would refuse:
- a changed slug or `apiOrigin`;
- a hand-made folder (no `GENERATED`);
- a generated folder with hand work in it;
- an upload outside `public/student/` or `public/dashboard/`;
- an asset the checker refuses.

## 3. Colour tokens

`brand.colors.{primary, secondary, accent}` are injected as
`html:root{--color-atlantic; --color-astral; --color-gold}` — the Tailwind v4 theme variables
that the components already use (`bg-atlantic`, `text-gold`, …). Token names are historical (Captain
English palette); they are now *roles* (primary/secondary/accent), not brand-specific colours.

**Page background (optional).** The redesigned screens (`ui_v2`, `staff_ui_v2`) tint the page with 7% of the primary and
selected items with 10%, so a red primary gives a pink page. `brand.colors.surfaces.{page, soft}` (hex) replace those
two in light mode, in both apps. Unset, nothing is written and the tints stay as they were; dark mode never changes.
The build stops when body text would fall under 4.5:1 on one of them.

## 4. What is configurable vs. client-specific code

| Configurable now | Still code (documented limitation) |
|---|---|
| Brand name/wordmark, legal name, contact, logos, favicon, title/description, colours, `lang` | ~130 hard-coded hex colours inside components (mostly landing + dashboard inline styles) — consolidate into tokens gradually |
| Landing page selection (`Landing.tsx` per client; a generic template and two shared landings provided) | Captain English landing components remain under `frontend/src/components/landing/` (client-specific by nature) |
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
