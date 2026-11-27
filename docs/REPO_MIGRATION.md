# Repository migration: `edtech-platform-fullstack`

Date: 2026-11-26. This repo is the single source of truth for the multi-teacher LMS.
The two old repos (`captain-english-fullstack`, `mahmoud-elsaeed-fullstack`) are read-only archives from now on.

## Repository model

- **Clients are folders, never branches.** Each teacher is a folder under `clients/<slug>/`.
- **`main`** = the platform core (backend, frontend, dashboard, deploy, docker) **plus every client folder**.
- **Every teacher deploys from the same `main`.** Only two things differ per server:
  - the build-time client selection: `VITE_CLIENT` (set on the server as `CLIENT_SLUG` in `.env`, which
    `docker-compose.prod.yml` passes to the frontend and dashboard images; the default is `captain-english`);
  - that server's own `.env`.
- **Branches are short-lived and for review only** (`client/<slug>`, `feat/...`, `fix/...`): merge into `main`, then delete.
  A fix on `main` reaches every teacher on their next deploy.
- Never create long-lived per-client branches, never fork the core per client.

```
clients/
  _template/          neutral starter for future teachers
  captain-english/    teacher #1 (Mohamed Awad)
  mahmoud-elsaeed/    teacher #2 (Mahmoud El-Saeed)
  brand.types.ts      shared BrandConfig type
  vite-brand-plugin.ts
```

| Teacher | Client folder | Build value (`CLIENT_SLUG` / `VITE_CLIENT`) | Server |
|---|---|---|---|
| Mohamed Awad (Captain English) | `clients/captain-english/` | `captain-english` | VPS Awad |
| Mahmoud El-Saeed | `clients/mahmoud-elsaeed/` | `mahmoud-elsaeed` | not deployed yet |

## Source repos and the exact commits imported

| Source | What | Commit |
|---|---|---|
| `captain-english-fullstack` | `main`, with full history (61 commits, 645 files) | `57055a5` Merge branch 'feat/academics-protection-payments' into main |
| `captain-english-fullstack` | tag `remediation-v1` | `b64b667` |
| `captain-english-fullstack` | branch `discovery/multi-client` (docs only, not merged) | `385df9c` |
| `mahmoud-elsaeed-fullstack` | client folder + public assets only (copied, not merged) | `b2381cb` Merge branch 'feat/frontend-mahmoud-elsaeed' |

Not imported: `captain-english-fullstack` branch `loadtest/capacity` (stays in the old repo only) and the other
local-only branches there.

GitHub note: the old repo `motazramadan8/edtech-platform-fullstack` was renamed to `mahmoud-elsaeed-fullstack`
before this repo was created under that name. The local `mahmoud-elsaeed-fullstack` folder's `origin` was repointed to
`https://github.com/motazramadan8/mahmoud-elsaeed-fullstack.git` first, so it cannot push here by mistake.

### Production status (updated 2026-11-26)

At import time this file assumed production ran **`df667fd`** and that the 10 commits below were not deployed.
That was out of date: they were deployed from the old repo on **2026-11-25** (server at `57055a5`, backup
`predeploy-20261125-175250`), and their migrations are applied. On **2026-11-26** the server moved to this repo and
now runs **`7f52ca2`** (see the deploy log in `docs/TESTING_AND_DEPLOYMENT_GUIDE.md`).

The 10 commits that were only local at import time (never pushed to the old GitHub repo):

```
57055a5 Merge branch 'feat/academics-protection-payments' into main
eb8bd95 feat(dev): seed_demo command for a complete demo academy
035b724 feat(payments): upload payment proof for staff review
4bff9ff feat(auth): live countdown while login is locked out
cfaea36 feat(family): show results, teacher feedback and notes to students and parents
99572dc feat(settings): manage question topics and note categories
d95b1aa feat(reports): analytics reports, activity monitoring and staff overview
f412760 feat(protection): server-side lecture progress and content protection
7e01abc feat(academics): teacher exam grading and a full student profile
988a655 fix(auth): accept every common phone number format at login
```

Migrations those commits added (`git diff --name-status df667fd 57055a5 -- 'backend/*/migrations/*.py'`), applied on 2026-11-25:

| App | Migration |
|---|---|
| core | `0001_demorecord` |
| courses | `0009_attempt_teacher_review` |
| courses | `0010_lectureprogress` |
| courses | `0011_questiontopic_settings` |
| payments | `0003_order_payment_proof` |
| settings_app | `0004_notecategory` |
| students | `0005_studentnote` |
| students | `0006_notecategory_fk` |
| students | `0007_studentnote_visible_to_family` |
| tracking | `0002_content_protection` |


## What was copied from `mahmoud-elsaeed-fullstack`, and what was not

Copied (from `main` at `b2381cb`; working tree, `main` and `feat/frontend-mahmoud-elsaeed` were verified identical for these paths):

| From | To |
|---|---|
| `frontend/clients/mahmoud-elsaeed/` (`Landing.tsx`, `brand.ts`, `landing/`) | `clients/mahmoud-elsaeed/` |
| `frontend/public/clients/mahmoud-elsaeed/` (`badge.svg`, `favicon.svg`, `iconmark.svg`, `mahmoud.webp`) | `frontend/public/clients/mahmoud-elsaeed/` |

`brand.ts` compiles unchanged against this repo's `brand.types.ts`. The only edit to the copied files is a Google Fonts
`@import` at the top of `clients/mahmoud-elsaeed/landing/landing.css` (Inter, Source Serif 4, Silkscreen), because this
repo's brand plugin does not inject `brand.fonts.googleFontsHref` (that swap only existed in the old mahmoud copy and was
deliberately not ported into the shared plugin).

Deliberately **not** copied:
- the whole backend (an outdated learning version), including its uncommitted `courses/` app, `settings.py`/`urls.py`
  edits, `requirements.txt` and `db.sqlite3`;
- the old copy's core frontend (`frontend/src`), shared client files (`brand.types.ts`, `vite-brand-plugin.ts`,
  `_template/`, `captain-english/`): this repo's versions are newer;
- the old plugin's `googleFontsHref` swap (see above);
- `.env` files, `node_modules`, `dist`, `.vite`, `__pycache__`, `.DS_Store`.

Mahmoud El-Saeed gets the default feature values: content protection and DevTools blocking are **on**.
Since the runtime flags (`docs/FEATURE_FLAGS.md`) these are per-server flags, not `brand.ts` fields. `brand.ts` still has placeholder contact
details (`TODO(client)`), which must be replaced before launch.

## Client folder rules

Client code lives outside `frontend/`, so it relies on two core mechanisms in `frontend/vite.config.ts`:

1. **`resolve.dedupe`** resolves shared libraries imported by client code from the app's `node_modules`
   (`react`, `react-dom`, `react-router-dom`, `motion`, `gsap`, `lenis`, `lucide-react`).
2. **The client Tailwind source plugin** (`clientTailwindSource`) adds `@source "<selected client folder>"` to
   `src/index.css`, so Tailwind generates the selected client's classes, and only that client's.

Rules:
- Any library a client landing imports must be declared in `frontend/package.json` `dependencies` **and** listed in
  `dedupe`. Otherwise the build fails with `failed to resolve import`.
- Both mechanisms reference folders and libraries only, **never client names**.

### Theming the student app

- Every colour the student app uses is a CSS variable in `frontend/src/index.css`; the values there are defaults.
  A client overrides them in `clients/<slug>/brand.ts` → `colors.theme` (`palette`, `shared`, `light`, `dark`;
  token names are typed in `clients/brand.types.ts`). `clients/vite-brand-plugin.ts` writes the overrides into
  the student app's `index.html` (not the staff dashboard's).
- Fonts: `brand.fonts.body` / `display` become `--font-body` / `--font-display`. Keep an Arabic family in each
  stack, so Arabic text keeps rendering in Noto Arabic.
- New code must use variables or semantic classes (`bg-background`, `bg-card`, `bg-sidebar`,
  `border-input-border`, …), not colour literals: `node scripts/check-hardcoded-colors.mjs` (a blocking CI job)
  fails on new hex/rgb literals, the Captain-named palette classes and non-status Tailwind hues.

## Handing over Captain English to the new repo (done 2026-11-26)

The Captain English server (VPS Awad, `/opt/captain-english`) now deploys from this repo: its `origin` is
`https://github.com/motazramadan8/edtech-platform-fullstack.git` (no token in the URL) and it runs `f420211`
(2026-11-26). The server still has **no GitHub credential**, so code is shipped as a git bundle (runbook §4 step 2b).
Root login is disabled: log in as `deploy` and use `sudo`.

```bash
git bundle create main.bundle <server-commit>..main && scp main.bundle deploy@<server>:/tmp/
# on the server (sudo -i):
git fetch /tmp/main.bundle refs/heads/main && git merge --ff-only FETCH_HEAD && rm /tmp/main.bundle
```

To pull directly instead, add a read-only deploy key to `edtech-platform-fullstack` and switch `origin` to the SSH URL.

## Checklist for the owner

- [x] Review and merge `client/mahmoud-elsaeed` into `main` (PR #1), branch deleted.
- [x] `discovery/multi-client` (docs only) merged into `main` (PR #2), branch deleted.
- [x] Archive both old GitHub repos (`captain-english-fullstack`, `mahmoud-elsaeed-fullstack`): archived 2026-11-26.
- [x] Student-app theming for every client, header avatar fallback, El-Saeed landing scroll (PR #3).
- [ ] Keep the local folders `EDTECH/captain-english-fullstack` and `EDTECH/mahmoud-elsaeed-fullstack` as backups
      (`captain-english-fullstack` also holds the unpushed `loadtest/capacity` branch and an untracked `loadtests/` folder).
- [x] Captain English server moved to this repo and deployed `7f52ca2` (2026-11-26).

## Known gaps before El-Saeed's first deploy

Still open (as of 2026-11-26, after PR #3):

Content and deployment
- `clients/mahmoud-elsaeed/brand.ts` has placeholder contact details (`TODO(client)`: phone, email, address).
- No server yet: El-Saeed needs his own server with its own `.env` (`CLIENT_SLUG=mahmoud-elsaeed`, secrets, hosts).

Assets (both fixed in Epic C: per-client `clients/<slug>/public/{student,dashboard}/`, see WHITE_LABEL_CONFIGURATION.md)
- The staff dashboard has no `/clients/mahmoud-elsaeed/favicon.svg` (`dashboard/public/` only has the Captain
  English favicon), so the El-Saeed dashboard build points to a missing favicon.
- `frontend/public/` ships in every client's build, so assets leak between clients (El-Saeed's files are in the
  Captain English build and vice versa).
- El-Saeed's app fonts (Inter, Source Serif 4) are loaded by the `@import` in his landing's `landing.css`, which
  ships in the global CSS bundle because the landing is imported statically. If the landing is ever code-split,
  load `brand.fonts.googleFontsHref` from `index.html` instead.

Staff dashboard
- **Staff dashboard theming** (separate job, later): `dashboard/` is its own Captain English design system
  (`--navy-*`, `--blue-*`, `--gold-*` and ~780 colour literals in 47 files, mostly inline styles). Only the name
  and title follow the brand; the student-app theme is deliberately not applied there.
- The staff dashboard has no client Tailwind source; add the same plugin if a client ever ships dashboard components.

Template and naming
- `clients/_template` still carries Captain English branding (name, email, titles, team name), so the CI
  "Template build contains no Captain English branding" step still fails (`continue-on-error`; re-checked on PR #3).
- **Captain-named tokens** (later, cosmetic): the palette classes keep their Captain English names
  (`chosen-blue`, `atlantic`, `astral`, `gold`, `maya`, `concrete-white`). Since PR #3 they are brand-overridable,
  so this is naming only; existing uses are frozen in `scripts/hardcoded-colors.allowlist.mjs`.

Resolved by PR #3 (kept here for the record): the student app (login, register, dashboard, courses, account, …)
follows the selected client's colours and fonts in light and dark; the header avatar no longer falls back to
Captain English initials; El-Saeed's landing no longer scrolls horizontally.

## CI soft failures (pre-existing)

Seen on the first CI run of this repo (run `45785557342`, all three jobs green). Listed only, not fixed:
- Lint (non-blocking): frontend 43 problems (40 errors, 3 warnings); dashboard 11 problems (9 errors, 2 warnings).
- Dependency audit (non-blocking): backend `pip-audit` reports 136 known vulnerabilities in 8 packages; frontend and
  dashboard `npm audit --audit-level=high` fail.
- Template branding check (non-blocking): fails in frontend and dashboard (see Known gaps).

## Handling teacher-specific requests

Always choose the **lowest** level that satisfies the request:

| Level | Request type | Where it goes |
|---|---|---|
| 1 | Branding / identity (landing, colors, logo, texts) | `clients/<slug>/` |
| 2 | A value the teacher changes himself | DB setting, editable from the dashboard |
| 3 | Turn an existing feature on/off | feature flag in the client's config |
| 4 | A new feature | built in core, behind a flag that is **OFF by default** |
| 5 | Truly unique to one teacher | extension: frontend in `clients/<slug>/`, backend as a Django app in `extensions/<slug>/` enabled only on that teacher's server. It plugs into core through generic hooks (signals / events / a router extension point), never by editing core for that teacher |

**Golden rule: core code never knows client names. No `if client == ...` anywhere in shared code.**

The default choice for a "special" request is **level 4**, because most of them get requested again by another teacher.

Note: the feature-flag system now exists (runtime flags, `docs/FEATURE_FLAGS.md`), which makes levels 3 and 4 possible.
The extension point (level 5) does not exist yet.
