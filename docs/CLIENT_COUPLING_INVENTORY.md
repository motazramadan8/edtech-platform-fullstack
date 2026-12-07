# Client Coupling Inventory

Everything on `main@57055a5` that is specific to client #1 (Captain English) or to the Egyptian market, and would
have to be parameterized before client #2 can run from the same codebase. Part of
[`PLATFORM_DISCOVERY.md`](PLATFORM_DISCOVERY.md) §3.

Labels: **V** = VERIFIED (read at the cited line), **I** = INFERRED, **U** = UNKNOWN.
Proposed homes:
* **brand** = `clients/<slug>/brand.ts` (public, build time)
* **client-assets** = `clients/<slug>/public/` (proposed new folder, copied into only that client's build)
* **client-landing** = `clients/<slug>/Landing.tsx` + `clients/<slug>/landing/*` (moved out of shared `src/`)
* **client-i18n** = `clients/<slug>/i18n/{ar,en}.json` overlay merged over core locales
* **env** = `backend/.env.prod` / `./.env` (runtime, per instance)
* **DB** = lookup tables / a new `ClientSetting` singleton, editable by staff
* **flag** = feature flag (one schema for backend + both SPAs; see PLATFORM_DISCOVERY "Proposals")
* **core** = code change in shared core (generalize; no per-client code)
* **locale-pack** = market rules package (e.g. `core/markets/eg.py`), selected by `CLIENT_MARKET`/`CLIENT_PHONE_COUNTRY`

"Proposed home" is a proposal, not a decision. Open choices are listed in PLATFORM_DISCOVERY "Questions".

## 1. Brand identity (names, contact, legal)

| # | Item | Location | Today | Proposed home | Label |
|---|---|---|---|---|---|
| B1 | Brand name and wordmark | `clients/captain-english/brand.ts:6` | brand file ✓ | brand (already) | V |
| B2 | Legal name (ar/en) | `clients/captain-english/brand.ts:7-8` | brand file ✓ | brand | V |
| B3 | Contact email is a **personal Gmail address** | `clients/captain-english/brand.ts:11`, also `clients/_template/brand.ts:8` | brand file, copied into the template | brand; replace with a role address; **remove from template** | V |
| B4 | Contact phone is a placeholder (`+20 100 000 0000`) | `clients/captain-english/brand.ts:10`, `clients/_template/brand.ts:8` | placeholder in production brand | brand (real value) | V |
| B5 | Page titles / meta description / admin title | `clients/captain-english/brand.ts:17-19` | brand ✓ (injected by `clients/vite-brand-plugin.ts:15-25`) | brand | V |
| B6 | `_template` client is a full copy of Captain English (name, legal name, email, titles, colours, teamName) | `clients/_template/brand.ts:6-27` | not neutral | brand (neutral placeholders). **Done (Epic C2):** "Your Brand", example.com, no real numbers; blocking CI | V |
| B7 | Backend brand defaults | `backend/project/settings.py:254-256` | default = Captain English | env (no client default; require it) | V |
| B8 | Hard-coded "Captain English" in landing components (alt text, wordmark, copyright "© 2025") | `frontend/src/components/landing/Footer.tsx:72,75,174`, `Navbar.tsx:63`, `CTASection.tsx:99`, `TargetSection.tsx:117`, `NewYearSection.tsx:56,84`, `NewYearModal.tsx:99,118` | shared `src/` | client-landing | V |
| B9 | Brand name inside translation strings | `frontend/src/i18n/locales/ar.json:249,400,401,408,415`, `en.json` same lines | shared locales | client-i18n overlay, or `{{brand}}` interpolation **Done (Epic C2):** `landing.*` moved to `clients/captain-english/i18n/`; shared strings name no brand (test + CI name check) | V |
| B10 | Dashboard design-system comments/tokens "Captain Blue", "Courage Gold" | `dashboard/src/index.css:4-23` | shared | core (rename to role tokens) | V |
| B11 | Dashboard "Captain icon" SVG and logo placeholder | `dashboard/src/components/layout/Sidebar.tsx:51-60`, `dashboard/src/pages/auth/LoginPage.tsx:104` | inline brand art | brand `assets.iconmark` | V |
| B12 | `teamName`, `rightsYear` | `clients/captain-english/brand.ts:33` | brand ✓ | brand (`rightsYear` → computed) | V |
| B13 | Optional social profiles on legal pages and the template and Mahmoud landings | `frontend/src/components/common/SocialLinks.tsx` | brand ✓ | Captain landing retains its placeholder links | V |
| B14 | Optional WhatsApp and support links | `frontend/src/constants/siteConfig.ts` | brand ✓ | student sidebar prefers supportUrl, then WhatsApp | V |
| B15 | Postman collection named for client #1 | `backend/captain_english_postman_collection.json` | repo | core (rename, generic hosts) | V |
| B16 | Comments mentioning the brand | `frontend/src/types/index.ts:1`, `backend/courses/management/commands/seed_courses.py:2` | cosmetic | core | V |

## 2. Visual design (colours, fonts, assets)

| # | Item | Location | Today | Proposed home | Label |
|---|---|---|---|---|---|
| D1 | Four brand colour roles | `clients/captain-english/brand.ts:24` → injected CSS vars | brand ✓ | brand | V |
| D2 | Same colours also hard-coded as Tailwind theme defaults | `frontend/src/index.css:9-13` | duplicated | core (defaults only; brand overrides) | V |
| D3 | Hard-coded hex colours: **≈128 in the student SPA** (121 in `components/landing/` across 16 files) and **≈729 in the dashboard** across 48 files. Top: `dashboard/src/pages/courses/CourseEditorPage.tsx` (146), `frontend/src/index.css` (83), `dashboard/src/pages/exams/ExamsPage.tsx` (58), `StudentsPage.tsx` (48), `dashboard/.../LoginPage.tsx` (39), `dashboard/src/index.css` (29) | counted with `grep -E '#[0-9a-fA-F]{6}'` | core: replace with semantic tokens over time. Landing hexes → client-landing. Dashboard hexes are mostly neutral UI greys, so only the brand ones need tokens. | V (counts) / I (split brand vs neutral) |
| D4 | Brand Google Fonts stylesheet in the student app (`%BRAND_FONTS%`) | `clients/vite-brand-plugin.ts`, `frontend/index.html` | brand ✓ | the staff dashboard keeps its own Alexandria/Marion design system and uses neither brand font, so adding the link would only load unused fonts | V |
| D5 | Logos, favicon, hero photos, two landing MP4 videos live in shared `frontend/public/` and ship in **every** client build | `frontend/public/{logo.svg,logo-dark.svg,favicon.svg,logos/*.png,photos/*.jpg,videos/*.mp4}` | shared | client-assets (copied per build). **Done (Epic C):** `clients/<slug>/public/student/`, blocking CI check | V |
| D6 | Dashboard favicon | `dashboard/public/favicon.svg` | shared | client-assets. **Done (Epic C):** `clients/<slug>/public/dashboard/favicon.svg` | V |
| D7 | Placeholder images from `placehold.co` in the landing | `frontend/src/components/landing/GradesSection.tsx:157`, `SkillsSection.tsx:5-12` (section commented out in `LandingPage.tsx:6`) | external | client-landing | V |
| D8 | Brand asset paths in brand file | `clients/captain-english/brand.ts:23` | brand ✓ | brand → client-assets | V |

## 3. Landing page

| # | Item | Location | Today | Proposed home | Label |
|---|---|---|---|---|---|
| L1 | Captain English bespoke landing (≈3,000 lines, 3D globe, hyperspeed, vocabulary, grade cards, New-Year promo modal) | `frontend/src/components/landing/*` (18 files), `frontend/src/pages/landing/LandingPage.tsx` | shared `src/`, wired via `clients/captain-english/Landing.tsx:6` | client-landing (move the folder under `clients/captain-english/`) | V |
| L2 | ReactBits visual components (≈5,600 lines) | `frontend/src/components/reactbits/*` | shared | core "landing kit" (reusable by any client landing) | V / I |
| L3 | Generic template landing has hard-coded Arabic button text | `clients/_template/Landing.tsx:20-21` | template | client-i18n / core i18n keys | V |
| L4 | New-Year promo content ("60/60") | `NewYearModal.tsx:118`, `NewYearSection.tsx:84`; flag `landingNewYearPromo` declared but unused | hard-coded | client-landing + flag | V |

## 4. Market rules (Egypt-specific)

| # | Item | Location | Today | Proposed home | Label |
|---|---|---|---|---|---|
| M1 | Phone normalization and validation (`01[0125]` + 8 digits; +20/0020 handling) | `backend/core/phone.py:21-59` (switch on `CLIENT_PHONE_COUNTRY`, `:38,55`) | backend partly configurable | locale-pack | V |
| M2 | Same rules duplicated in the student SPA | `frontend/src/lib/registerValidation.ts:34-49` | hard-coded EG | locale-pack mirrored in TS, or validate server-side only | V |
| M3 | Same rules duplicated in the dashboard | `dashboard/src/lib/staffValidation.ts:5,33` | hard-coded EG, English-only error text | same | V |
| M4 | Student prices, payment instructions and staff order amounts use brand currency | `frontend/src/lib/format.ts`, `PaymentProof.tsx`, staff `OrdersPage.tsx` | brand ✓ | EGP remains in staff `CoursesPage.tsx:145,204`, `CourseBuilderPage.tsx:585` and staff locale labels | V |
| M5 | Locales `ar-EG`, `en-EG`, `en-GB` | `frontend/src/lib/format.ts:13,33`, `frontend/src/pages/dashboard/OrdersPage.tsx:18`, `dashboard/src/i18n/index.ts:42` | hard-coded | brand `locale` | V |
| M6 | Time zone `Africa/Cairo`, language `ar` defaults | `backend/project/settings.py:118-119` | env with EG default | env | V |
| M7 | Local nationality name `'مصرية'` decides required identity documents | `backend/settings_app/models.py:22`, `settings_app/migrations/0002…py:15`, `0003…py:15`; `students/serializers.py:17-26` | `getattr` fallback, no env var | DB (`Nationality.is_local` boolean) or env | V |
| M8 | Required identity documents (birth certificate, national ID card; residence permit / passport for foreigners) | `backend/students/models.py:35-42,78-79`; `students/serializers.py:17-26,99` | model fields (required birth certificate) | flag `identity_documents` + core (make optional) | V |
| M9 | Academic grades as code choices (1st/2nd/3rd secondary) | `backend/students/choices.py:3-7`; used by `CourseAudience.academic_grade` (`courses/models.py:106`) | choices in code, values stored | DB lookup table (`Grade`) via additive migration | V |
| M10 | Student tracks SCHOOL / IG / ADULT, separate models and endpoints | `backend/accounts/choices.py:7-11`; `students/models.py:8,68,104`; `students/urls.py:7-9` | code | core + flag `student_tracks` (enforce in backend + UI) | V |
| M11 | Governorates (27 Egyptian), education systems (ثانوي عام / بكالوريا / أزهري), contact slots, English levels | `backend/settings_app/management/commands/seed_choices.py:6,36,42,47` | seed command; DB-editable afterwards | DB + market seed pack (`seed_choices --market eg`) | V |
| M12 | Nationality list (Arabic) | `backend/settings_app/constants_nationalities.py` (167 lines), data migration `settings_app/migrations/0003_full_nationality_list.py` | data migration runs on **every** new instance | DB seed (market pack); keep the migration but make it market-aware later | V |
| M13 | Parent accounts auto-created from father/mother phones, password = phone | `backend/students/services.py:12-31` | hard-coded | flag `parent_login_policy` | V |
| M14 | Legal pages name Egyptian law and the Egyptian pound | `frontend/src/pages/legal/TermsAndConditions.tsx:98-99,133-134`; `ReturnPolicy.tsx` | hard-coded text | client-i18n / `clients/<slug>/legal/*.md` | V |
| M15 | Payment methods: InstaPay / wallet (Egyptian rails) | `backend/payments/choices.py:12-16`; env `PAYMENT_*` (`settings.py:262-264`) | choices in code | env + core (`PAYMENT_METHODS` list setting) | V |
| M16 | Backend user-facing messages Arabic-only | e.g. `backend/media_access/validators.py:38`, choices labels | code | core (gettext) | V |
| M17 | Ad-block probe calls Google's ad domain | `frontend/src/lib/contentProtection.ts:15` | third-party request from every student page | core (document in privacy notice) / flag | V |
| M18 | WhatsApp deep links | `dashboard/src/pages/students/StudentActions.tsx:14` | hard-coded `wa.me` | core (works internationally) | V |

## 5. Domains, paths, infrastructure

| # | Item | Location | Today | Proposed home | Label |
|---|---|---|---|---|---|
| I1 | Client #1 domains (`awaad-english.com`, `www.`, `dashboard.`, `api.`) | `DEPLOY.md:9-16,117-134`; `docs/TESTING_AND_DEPLOYMENT_GUIDE.md` §3-§4 | docs only (V: not in code) | client registry (`clients/<slug>/deploy.yml`) + env | V |
| I2 | Client #1 VPS public IP written in docs | `DEPLOY.md:10,26-29` | committed in a private repo | client registry outside the app repo, or ops repo | V |
| I3 | Deploy path `/opt/captain-english` (docs) vs `/opt/lms` (Nginx templates) | `DEPLOY.md:11`, `deploy/nginx/api.conf:15,23,33` | inconsistent | registry var `deploy_path` → generated Nginx | V |
| I4 | Nginx templates with `example.com` | `deploy/nginx/{api,frontend,dashboard}.conf` | manual copy + edit | generated from registry | V |
| I5 | Dev compose container names / DB name | `docker-compose.yml:4,8,23,47,63` | `captain_english_*` | core (neutral names) | V |
| I6 | Default `VITE_CLIENT=captain-english` | `frontend/vite.config.ts:8`, `dashboard/vite.config.ts:8`, `docker/*/Dockerfile.prod:16`, `docker-compose.prod.yml:82,95` | default | build must fail if not set (no silent default) | V |
| I7 | Backups named `lms`, under `/var/backups/lms` | `deploy/backup.sh:3,9` | generic | registry var | V |
| I8 | GitHub repo name / owner in clone instructions | `DEPLOY.md:63,69` | docs | ops runbook | V |

## 6. Seed and demo data

| # | Item | Location | Today | Proposed home | Label |
|---|---|---|---|---|---|
| S1 | Course content seeds for client #1 | `backend/courses/management/commands/seed_courses.py`, `seed_comprehension.py` | shared repo | `clients/captain-english/seed/` or delete | V |
| S2 | Demo academy with `@demo.captain-english.test` emails | `backend/core/management/commands/seed_demo.py:421,433` | shared | core (domain from `CLIENT_SLUG`) | V |
| S3 | Test users with fixed phones and phone passwords | `backend/students/management/commands/createtestdata.py` | shared | dev only; guarded: refuses with DEBUG=False unless `--allow-production` (SEC-2) | V (per audit §5) |
| S4 | Behaviour seed | `backend/tracking/management/commands/seed_behavior.py` | shared | dev only; guarded: refuses with DEBUG=False unless `--allow-production` (SEC-2) | V |
| S5 | **Client #1 sample media tracked in Git** (brand-identity PDF, module images, a lecture MP4, sample identity documents) | `backend/media/**` (22 files) | tracked | remove from Git (see PLATFORM_DISCOVERY §9) | V |
| S6 | Sample identity document fixture | `backend/test_fixtures/sample_doc.jpg` | tracked (despite `.gitignore`) | keep a synthetic fixture under `backend/*/tests/fixtures/` | V |

## 7. Feature switches that differ per client (see FEATURE_INVENTORY §8)

| # | Item | Location | Today | Proposed home | Label |
|---|---|---|---|---|---|
| F1 | Parent dashboard | `settings.py:268`; `brand.ts:32` (unused) | two switches, one ignored | flag | V |
| F2 | Behaviour tracking | `settings.py:269` (default True); SDK always starts (`TrackerBridge.tsx:21-29`) | backend-only switch | flag (also stop the SDK) | V |
| F3 | Content protection | `settings.py:271`; `brand.ts:32` | two independent switches | flag (one value, served at runtime) | V |
| F4 | DevTools blocker | `brand.ts:32` | frontend only | flag | V |
| F5 | Student tracks | `settings.py:272` | exposed only | flag (enforce) | V |
| F6 | Cart, New-Year promo | `brand.ts:32` | unused | flag or delete | V |
