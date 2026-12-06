# Design: student app redesign (then the staff dashboard)

Status: proposal, for review. Docs only: nothing here changes code.

The owner approved four reference mockups (Main, Course, Exam, and the Main screen again in a second teacher's
colours). They are kept outside this repository and are **visual reference only**: no client name, logo, colour
or text from them is copied into the repo, and none of their data is real. This document turns them into a plan
that every client can use with its own two colours.

Principle: **the redesign changes how screens look, never what they do.** Routes, API calls, permission checks,
feature and flag checks, content protection and the watermark stay exactly as they are (§4).

## 1. Theming: two colours per client

### 1.1 What a client supplies

Each client supplies only **primary**, **accent**, its **logo** and its **name**, in the existing per-client
config, `clients/<slug>/brand.ts` (`colors.primary`, `colors.accent`, `assets`, `name`). Today that file also
carries `colors.secondary` and an optional `colors.theme` with about 60 overridable tokens
(`clients/brand.types.ts`). The redesign does not need them:

- New screens read only tokens derived from primary and accent (§1.2).
- `secondary` and `theme` keep working for the old screens until the last old screen is removed (§7, PR 13),
  then they are dropped from the type. A build that still sets them fails with a clear message.

Colours stay **build-time** (the brand plugin, `clients/vite-brand-plugin.ts`, already writes them into
`<style id="brand-tokens">` in the HTML). Nothing loads them at runtime, so there is no flash of wrong colours and
no backend change. The runtime client config (`/api/client-config/`, `backend/core/client_config.py`) keeps
flags and non-secret settings only.

### 1.2 Everything else is derived

The mockups derive every tint from the two colours with `color-mix()`, and the app does the same, in one tokens
file (§2.1):

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--surface-page` | `color-mix(in srgb, var(--brand-primary) 7%, var(--neutral-50))` | `color-mix(… 10%, var(--neutral-950))` | page background |
| `--surface-card` | neutral white | neutral 900 | cards, nav, header |
| `--tint-primary` | `color-mix(… primary 10%, var(--surface-card))` | `… 18% …` | active nav item, selected chip |
| `--tint-accent` | `color-mix(… accent 22%, var(--surface-card))` | `… 28% …` | stat icons, badges |
| `--on-primary`, `--on-accent` | computed (§1.3) | computed | text and icons on a filled colour |
| `--primary-ink`, `--accent-ink` | computed (§1.3) | computed | primary or accent used **as text** on a card |
| `--status-good / warn / bad` (+ `-bg`) | fixed neutrals (they already exist) | same | results, completion |

Neutrals (greys, white and the dark surfaces) are fixed by the platform, never per client. The mockups' hard-coded
greys and the hard-coded green and brown become these tokens. The existing guard
`scripts/check-hardcoded-colors.mjs` already fails a build that adds a raw colour to `frontend/src`, so every new
screen must use tokens.

### 1.3 Contrast rules (WCAG AA, 4.5:1 for text)

CSS cannot measure contrast, so the brand plugin computes four values when it builds, once per client:

1. **`--on-primary`**: white if white on primary reaches 4.5:1, otherwise near-black. One of the two always
   passes, because for any colour the better of black or white reaches at least 4.58:1. The same rule gives
   **`--on-accent`**. The mockups' accent buttons with dark text are this rule.
2. **`--primary-ink`**: the primary colour, mixed with black (light mode) or white (dark mode) in steps of 5%
   until it reaches 4.5:1 on `--surface-card` and on `--tint-primary`. A dark primary needs no change; a light one
   (for example a pastel) is darkened only where it is used as text, links or active-nav text. Filled buttons keep
   the true colour and use `--on-primary` for their text.
3. **`--accent-ink`**: the same for accent. Accent is never used as text without it, since accents are often
   light. In the mockups this is the hand-picked brown text on the accent tint.
4. **Non-text parts** (progress fills, focus rings, chart bars) need 3:1 against their background. If primary
   fails that on the card, the bar uses `--primary-ink`.

The plugin writes the computed values next to the two colours and **prints a warning** when it had to adjust one,
naming the client slug (in the build output, never in core code). Unit tests cover both test colour pairs (§6.1),
a very light primary, and a very dark accent.

### 1.4 Dark mode and English (LTR)

- **Dark mode**: it already exists (`ThemeContext`, `.dark` on the root). Each derived token has a dark value
  built from the same two colours on dark surfaces, and the inks are recomputed for the dark card.
- **LTR / English**: it already exists (`LanguageToggle`, i18n `ar` / `en`).
  - New components use logical properties only (`ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`, `text-start`).
  - Direction arrows (back, chevrons, "continue") flip with `rtl:` / `ltr:` variants.
  - Times, phone numbers, scores and video timestamps sit in `dir="ltr"` spans, as the mockups do.
  - Every visible string comes from `i18n/locales/{ar,en}.json`; no new hard-coded Arabic.
- **Fonts** stay per client (`brand.fonts`). The mockups use Alexandria for headings and IBM Plex Sans Arabic for
  text; whether these become the template default is open question 1.

## 2. Design tokens and shared components

### 2.1 Where they live

| What | Where | Note |
|---|---|---|
| Derived tokens (§1.2), light and dark | `frontend/src/styles/tokens.css`, imported by `index.css` | Tailwind `@theme inline` names map onto them, e.g. `bg-surface-card`, `text-primary-ink` |
| Contrast computation | `clients/vite-brand-plugin.ts` (+ a small pure module with tests) | runs once at build |
| Shared screen components | `frontend/src/components/kit/` | `components/ui/` stays the shadcn layer, generated and untouched |
| App shell (side nav, top bar) | `frontend/src/components/dashboard/` | replaces `DashboardLayout`, `DashboardSidebar` and `DashboardHeader` behind the switch (§6.2) |

### 2.2 The kit (one component each, used by every screen)

| Component | From the mockups | Notes |
|---|---|---|
| `Card` | white rounded panels (radius 24–28) | variants: plain, outlined-active (primary outline), filled-primary (hero) |
| `Button` | filled primary, filled accent, quiet, icon button (48 px) | text uses `--on-*`; minimum touch target 44 px |
| `SideNav` / `NavItem` | the student side menu, active item tinted | collapses into a bottom sheet or drawer under 768 px |
| `TopBar` | search, cart, notifications, user chip | each part renders only if its data or flag exists (§5) |
| `PageHeader` | breadcrumb, back button, title, meta row | breadcrumbs from the route, never hard-coded |
| `ProgressBar` | course and lesson progress | `role="progressbar"` with `aria-valuenow`; label says what is measured (§5) |
| `Chip` / `Badge` | "Unit 1", "20 questions", score pills | tones: primary, accent, good, warn, bad |
| `ListRow` | lesson rows, "required from you" rows, result rows | leading icon box, title, subtitle, trailing slot; one row type for all lists |
| `StatTile` | "lessons", "average" tiles | hidden when its value is unknown, never shown as 0 |
| `CourseCard` | course grid card | replaces `components/dashboard/CourseCard.tsx` behind the switch |
| `EmptyState` | (not in the mockups) | icon, one line and one action; used whenever a list is empty |
| `Skeleton` | (not in the mockups) | loading state with the same shapes, so the layout does not jump |

Every kit component gets a test that it renders in RTL and in LTR, and in light and in dark.

## 3. Screen inventory

### 3.1 Student app (phase 1)

Every route in `frontend/src/router/index.tsx`, and the mockup it follows. Screens without a mockup use the same
kit and spacing.

| Route | Screen | Mockup | Gated by today |
|---|---|---|---|
| `/dashboard` | home | **Main** | sign-in |
| `/courses` | my courses | Main (course grid) | sign-in |
| `/courses/:courseId` | course detail / purchase | Course (content list) + Main card | sign-in |
| `/courses/:courseId/modules/:moduleId` | module | Course (content list) | sign-in |
| `/courses/:courseId/lectures/:lectureId` | lecture | **Course** | sign-in; `lecture_chapters`, `interactive_questions` features inside |
| `/courses/:courseId/documents/:documentId` | document viewer | Course (header + frame) | sign-in |
| `/courses/:courseId/assessments/:assessmentId` | exam start and the exam itself | **Exam** (start); in-exam screens use the kit | sign-in |
| `/results` | results | Main (results card, stat tiles) | sign-in |
| `/cart`, `/checkout` | cart, checkout | none | `cart` flag |
| `/orders` | orders | none | sign-in |
| `/account` | account | none | sign-in |
| `/parent-dashboard` | parent home | Main (layout) | `parent_dashboard` flag + parent sign-in |
| `/login`, `/register`, `/pending-approval` | auth | none (card on the tinted page) | guest / pending guards |
| `/terms`, `/return-policy`, `*` | legal, 404 | none | public |
| `/` | landing | **not in scope**: each client's own `clients/<slug>/Landing.tsx` | public |

### 3.2 Staff dashboard (phase 2, later)

The staff app (`dashboard/src/pages/`, 34 pages in 14 areas: overview, students, courses, studio, library,
questions, assessments, exams, orders, behavior, reports, staff, settings, auth) follows after the student app is
done, with its own short design note and, if the owner wants, its own mockups (open question 10). It reuses the
token rules of §1 (the dashboard reads the same `brand.ts`) and copies or shares the kit; that choice is made
then.

## 4. Must NOT change

Each redesign PR keeps these exactly, and its tests prove it.

1. **The watermark on lectures and exams**: same content, same density, same behaviour.
   - Text: `frontend/src/lib/watermark.ts`, student name · phone · date.
   - Component: `components/video/Watermark.tsx`:
     - one moving copy, every 3.5 s on lectures and 4.5 s on exams;
     - a tiled copy of 24 tiles on lectures and 36 on exams (`fixed`), opacity 0.16;
     - `z-30`, `pointer-events-none`, copy blocked;
     - the tamper check pauses the player when the mark is removed, hidden, or below 0.15 opacity.
   - Where it appears: `ProtectedPlayer.tsx` (lectures) and `AssessmentPage.tsx` (exams).
   - The mockups show a simpler watermark (phone and date only, a different grid). That is only an illustration;
     **the real watermark is not redesigned**. New screens must not:
     - place anything above it (z-index) over the player or exam;
     - give it a background that hides it;
     - change its colour, opacity, size, rotation or interval;
     - wrap it in a container that clips it.
2. **Content protection**: `ContentProtectionGuard`, `DevtoolsGuard`, `ProtectedPlayer` (HLS, signed media), the
   PDF viewer in `DocumentPage`, and the `content_protection` / `block_devtools` flags. The new player chrome
   (chapter chips, question markers on the timeline) sits **inside** the existing protected player, below the
   watermark.
3. **Every route** in `router/index.tsx`: same paths, same guards (`AuthGuard`, `PendingGuard`, `ParentGuard`),
   and the same `FlagRoute`s (`cart`, `parent_dashboard`).
4. **Every API call**: the RTK Query endpoints in `frontend/src/services/` are not changed. A screen may show
   less (for example a tile hidden when its data is missing), never call more or other endpoints. New data comes
   only through the separate data PRs of §5.
5. **Every permission, feature and flag check**: each `useFlag`, `useFeature`, `FeatureGate`, `FeatureRoute` and
   `FlagRoute` keeps its key and its place. A redesigned screen that moves a gated element moves its gate with
   it. This includes PR 2 onward of `docs/design/all-modules-behind-flags.md` when those land.

**Proof in every PR**:
- A test that lists every route path and guard. Its snapshot is taken in PR 1 and must not change.
- A test that lists every feature and flag key read under `src/`, with the same rule. `scripts/flags.py check`
  also stays green.
- The existing watermark and protection tests run unchanged.
- A new test renders the lecture and exam screens under the new shell and asserts:
  - the watermark element is there with the same props;
  - nothing in the shell has a higher z-index over the player;
  - its computed opacity is unchanged.

## 5. UI ideas that need data

The rule: **the UI never invents data.** If the data is missing, the element is hidden (not shown as 0 or as a
placeholder). New data is a separate, later backend PR with its own review.

| Mockup element | Data today | Plan |
|---|---|---|
| **Weekly goal** ("3 of 5 lessons this week" + bar) | none: no goal is stored anywhere | Hidden in phase 1. Later data PR **D2**: a goal per course set by staff (or per student, open question 5), plus "lectures opened this week" from `LectureProgress.first_opened_at` |
| **Study time** tile ("9.5 h") | `watch_time_minutes` exists, but it comes from behaviour tracking (`BehaviorSession`), so only where the `behavior_tracking` flag (later the `student_tracking` key) is on | Shown only when the tracking module is on and the value is present; otherwise the tile is hidden |
| **Lessons completed** tile ("14") | `lectures_watched` in `/api/students/me/overview/` counts lectures **opened** (`LectureProgress`), not finished | Shown with an honest label ("lessons opened"). Real completion (watched %) is open question 7 / data PR **D4** |
| **Course progress %** on cards and the lecture header | `completion_pct` per course: opened ÷ total | Shown, labelled as above |
| **Average grade** tile, **latest results** card | `avg_pct`, `latest_results` exist (results overview) | Shown; hidden for a student with no attempts |
| **"Required from you"** list (today / this week, with "ends 8 pm") | No deadlines: assessments have no open/close time and lectures have no due date | Phase 1: "**next up**" without dates, from data that exists: the next unopened lecture in each enrolled course, and assessments not attempted yet. The "today / this week / ends at" grouping needs data PR **D1** (open and close time on an assessment, set by staff) |
| **"Continue lesson 4"** hero button | course `last_accessed` exists; the last lecture per course is in `LectureProgress.last_opened_at` but not in the API | Phase 1: link to the course with the latest `last_accessed`. Lecture-level "continue" needs data PR **D3** (one field in the overview) |
| **Exam start**: questions, duration | `question_count`, `time_limit` exist | Shown |
| **Exam start**: attempts allowed, pass mark, closing time | none of the three exists | Hidden. Data PR **D1** adds them if wanted (open question 6) |
| **Lecture**: minutes, chapters, in-video questions | `duration`, chapters (`lecture_chapters`), checkpoints (`interactive_questions`) exist | Shown, each inside its existing feature check |
| **Lecture**: "you will learn" bullets | none: only `description` | Phase 1 shows the description. A list field is data PR **D5**, only if wanted |
| **Search** in the top bar | no search endpoint | Phase 1: filters the student's own course and lecture list already loaded. Server search is not planned |
| **Notifications** bell | none (the bell is commented out in `DashboardHeader.tsx`) | Not shown. Notifications are out of scope (open question 8) |
| **Student chip** (name, grade) | in the profile already loaded | Shown |

## 6. Rollout

### 6.1 How the owner reviews each PR visually

Each UI PR includes a **screenshot set** made by a script added in PR 2 (`scripts/ui-shots`). It builds the
student app with fixture data (no server, no real accounts) and captures every changed screen in every
combination of:

- **mode**: light, dark;
- **language**: Arabic RTL, English LTR;
- **width**: phone (390 px), desktop (1440 px);
- **colour pair**: two test pairs that belong to no client:
  - the template's own colours (`clients/_template/brand.ts`);
  - a "stress" pair with a very light primary and a dark accent, which exercises the contrast fallback of §1.3.

That is 16 images per screen, attached to the PR as a CI artifact and linked in the PR body.

The owner approves the look on the PR. The writer never decides a visual question alone. The fixture data is made
up and marked as such; it is never shown in the app.

### 6.2 How a client receives it only after approving

| Option | How | For | Against |
|---|---|---|---|
| A. Release timing | merge to main; a client simply does not deploy the release until it approves | no extra code | every other fix for that client waits too; one release would carry the whole redesign at once |
| B. Build-time switch in `brand.ts` (`ui: 'v2'`) | each client's build picks old or new screens | nothing new on the server | a rebuild and redeploy to switch or roll back; both screen sets in the code until cleanup |
| **C. Runtime server flag `ui_v2`** (recommended) | a new flag in `backend/core/flags.py`, **default off**, set per server in the client config; the shell and each redesigned screen pick old or new by `useFlag('ui_v2')` | releases keep flowing to every client; turning it on or rolling it back is a config change with no rebuild; a client sees nothing new until its flag is on | both screen sets live side by side until the cleanup PR; the bundle is somewhat larger meanwhile |

Recommendation: **C**.
- This is a plain server flag, not a signed feature: it is cosmetic, not something a client pays for.
- Captain's flag stays off, so Captain behaves exactly as today through every release, until the client approves.
  The owner then switches it on in that server's config. If anything looks wrong, switching it off brings back the
  old screens with no rebuild.
- The old screens are deleted only in the last PR (PR 13), after every client is on `ui_v2`.

## 7. PR split

Each PR is one task and keeps §4. UI PRs 4 to 12 come with the screenshot set (§6.1).

| # | PR | Contents |
|---|---|---|
| 0 | this document | design only |
| 1 | invariants | route and guard snapshot test, feature and flag usage snapshot test, watermark and protection assertions (§4); no visual change |
| 2 | switch + screenshots | the `ui_v2` server flag (default off) and the `scripts/ui-shots` harness with fixtures |
| 3 | tokens | `tokens.css`, contrast computation in the brand plugin with unit tests, dark values; old screens untouched |
| 4 | kit | §2.2 components with their tests; not used by any screen yet |
| 5 | shell | new side nav and top bar under `ui_v2` |
| 6 | home | `/dashboard` per Main, with existing data only (§5) |
| 7 | courses | `/courses`, course detail, module |
| 8 | lecture | lecture page per Course; watermark and protection tests must pass unchanged |
| 9 | exam | exam start per Exam, and the in-exam screens; watermark tests must pass unchanged |
| 10 | results | `/results` |
| 11 | shop | cart, checkout, orders |
| 12 | the rest | account, parent home, auth, pending approval, legal, 404 |
| 13 | cleanup | after every client is on `ui_v2`: delete the old screens, the flag, and `secondary` and `theme` from the brand type |

**Data PRs** (separate, later, each only if the owner wants it; backend plus staff UI, then the student element
appears):
- **D1** exam window, attempts allowed, pass mark;
- **D2** weekly goal;
- **D3** last lecture in the overview;
- **D4** real lesson completion;
- **D5** "you will learn" list.

**Phase 2**: the staff dashboard (§3.2), with its own note and PR list.

## 8. Open questions for the owner

1. **Fonts**: should Alexandria (headings) and IBM Plex Sans Arabic (text) become the default for new clients,
   or should each client keep its own fonts?
2. **Colours**: is it fine to drop each client's third colour ("secondary") and the advanced colour overrides
   once all screens are redesigned, so every client has exactly two colours?
3. **Switch**: is the per-server `ui_v2` switch (§6.2, option C) the way you want clients to receive the new
   look?
4. **Light colours**: if a client's colour is too light to read as text, we darken it only for text. Is that
   acceptable, or should we ask the client for a darker colour instead?
5. **Weekly goal**: who sets it: the teacher for each course, the student, or a fixed number?
6. **Exams**: do you want real exam closing times, attempt limits and pass marks? These are new features with
   staff screens, not only a design change.
7. **"Lessons completed"**: today we only know a lesson was opened. Is "opened" good enough for now, or do you
   want real completion (how much of the video was watched)?
8. **Notifications**: leave the bell out for now?
9. **Search**: is searching only the student's own courses and lessons enough?
10. **Staff dashboard**: will there be mockups for it, or should it follow the student app's style directly?
