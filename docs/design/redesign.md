# Design: student app and staff dashboard redesign

Status: approved direction, with the owner's decisions of 2026-12-06 folded in (§8). Docs only: nothing here
changes code.

The owner approved reference mockups: four for the student app (Main, Course, Exam, and the Main screen again in a
second teacher's colours) and three for the staff dashboard (StaffHome, CourseBuilder, Studio). They are kept outside this repository and are **visual reference only**: no client name, logo, colour
or text from them is copied into the repo, and none of their data is real. This document turns them into a plan
that every client can use with its own two colours.

Scope:
- **Phase 1** is the student app (`frontend/`).
- **Phase 2** is the staff dashboard (`dashboard/`), §3.2. It defaults to light mode, with dark mode as an option,
  and uses the same two-colour tokens. Inside phase 2 the order is Lecture Studio, then the course builder, then
  staff home.

Principle: **the redesign changes how screens look, never what they do.** Routes, API calls, permission checks,
feature and flag checks, content protection and the watermark stay exactly as they are (§4). The deliberate
changes are in the watermark's layering only (§4.1):
- the exam watermark is rendered at the top level of the page;
- the lecture watermark stays inside the player and moves above the player controls.

## 1. Theming: two colours per client

### 1.1 What a client supplies

Each client supplies exactly two colours, **primary** and **accent**, plus its **logo** and its **name**, in the
existing per-client config, `clients/<slug>/brand.ts` (`colors.primary`, `colors.accent`, `assets`, `name`).

- The third colour (`colors.secondary`) and the advanced overrides (`colors.theme`, about 60 tokens in
  `clients/brand.types.ts`) are **dropped**. New screens never read them.
- The old screens still read them while both screen sets exist (§6.2), so the type keeps them until the cleanup
  PR (§7, PR 13). From then on, a build that sets them fails with a clear message.

Colours stay **build-time**: the brand plugin, `clients/vite-brand-plugin.ts`, already writes them into
`<style id="brand-tokens">` in the HTML. Nothing loads them at runtime, so there is no flash of wrong colours and
no backend change. The runtime client config (`/api/client-config/`, `backend/core/client_config.py`) keeps flags
and non-secret settings only.

**Fonts.** Alexandria (headings) and IBM Plex Sans Arabic (text) are the fonts of every client in the new
screens, loaded by the student app itself. The per-client `brand.fonts` stays only for the old screens and the
client's own landing page (`clients/<slug>/Landing.tsx`, out of scope).

### 1.2 Everything else is derived

The mockups derive every tint from the two colours with `color-mix()`, and the app does the same, in one **new**
tokens file, `frontend/src/styles/tokens.css` (the `styles/` folder does not exist yet).

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--surface-page` | `color-mix(in srgb, var(--brand-primary) 7%, var(--neutral-50))` | `color-mix(… 10%, var(--neutral-950))` | page background |
| `--surface-card` | neutral white | neutral 900 | cards, nav, header |
| `--tint-primary` | `color-mix(… primary 10%, var(--surface-card))` | `… 18% …` | active nav item, selected chip |
| `--tint-accent` | `color-mix(… accent 22%, var(--surface-card))` | `… 28% …` | stat icons, badges |
| `--on-primary`, `--on-accent` | computed (§1.3) | computed | text and icons on a filled colour |
| `--primary-ink`, `--accent-ink` | computed (§1.3) | computed | primary or accent used **as text** on a card |
| `--status-good / warn / bad` | existing (`index.css`) | existing | results, completion |
| `--status-good-bg / warn-bg / bad-bg` | **new**: `color-mix(… status 14%, var(--surface-card))` | `… 22% …` | score pills, done marks |

A client may replace the light `--surface-page` and `--tint-primary` with its own hex colours
(`brand.colors.surfaces`, docs/WHITE_LABEL_CONFIGURATION.md §3); every other token stays derived.

Neutrals (greys, white and the dark surfaces) are fixed by the platform, never per client. The mockups'
hard-coded greys and the hard-coded green and brown become these tokens. The existing guard
`scripts/check-hardcoded-colors.mjs` already fails a build that adds a raw colour to `frontend/src`, so every new
screen must use tokens.

### 1.3 Contrast rules (WCAG AA, 4.5:1 for text)

CSS cannot measure contrast, so the brand plugin computes four values when it builds, once per client:

1. **`--on-primary`**: white if white on primary reaches 4.5:1, otherwise near-black. One of the two always
   passes, because for any colour the better of black or white reaches at least 4.58:1. The same rule gives
   **`--on-accent`**.
2. **`--primary-ink`**: a client colour that is too light is darkened **automatically, and only where it is used
   as text** (owner's decision). The plugin mixes primary with black (light mode) or white (dark mode) in steps
   of 5% until it reaches 4.5:1 on `--surface-card` and on `--tint-primary`. A dark primary needs no change.
   Filled buttons keep the true colour and use `--on-primary` for their text.
3. **`--accent-ink`**: the same for accent, which is never used as text without it.
4. **Non-text parts** (progress fills, focus rings, done checks) need 3:1 against their background. If primary
   fails that on the card, the part uses `--primary-ink`.

The plugin prints a warning in the build output when it had to adjust a colour (never in core code). Unit tests
cover both test colour pairs (§6.1), a very light primary, and a very dark accent.

### 1.4 Dark mode and English (LTR)

- **Dark mode**: it already exists (`ThemeContext`, `.dark` on the root). Each derived token has a dark value
  built from the same two colours on dark surfaces, and the inks are recomputed for the dark card.
- **LTR / English**: it already exists (`LanguageToggle`, i18n `ar` / `en`).
  - New components use logical properties only (`ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`, `text-start`).
  - Direction arrows (back, chevrons, "continue") flip with `rtl:` / `ltr:` variants.
  - Times, phone numbers, scores and video timestamps sit in `dir="ltr"` spans, as the mockups do.
  - Every visible string, including the new "خلّصت الدرس" button (§5), comes from `i18n/locales/{ar,en}.json`;
    no new hard-coded Arabic.

## 2. Design tokens and shared components

### 2.1 Where they live

| What | Where | Note |
|---|---|---|
| Derived tokens (§1.2), light and dark | `frontend/src/styles/tokens.css` (new), imported by `index.css` | Tailwind `@theme inline` names map onto them, e.g. `bg-surface-card`, `text-primary-ink` |
| Contrast computation | `clients/vite-brand-plugin.ts` (+ a small pure module with tests) | runs once at build |
| Shared screen components | `frontend/src/components/kit/` | `components/ui/` stays the shadcn layer, generated and untouched |
| App shell (side nav, top bar) | `frontend/src/components/dashboard/` | new versions next to `DashboardLayout`, `DashboardSidebar` and `DashboardHeader`, chosen by the switch (§6.2) |
| Watermark layer | `frontend/src/components/video/Watermark.tsx` | same component; the exam layer is rendered at the top level of the page, the lecture layer stays inside the player (§4.1) |

### 2.2 The kit (one component each, used by every screen)

| Component | From the mockups | Notes |
|---|---|---|
| `Card` | white rounded panels (radius 24–28) | variants: plain, outlined-active (primary outline), filled-primary (hero) |
| `Button` | filled primary, filled accent, quiet, icon button (48 px) | text uses `--on-*`; minimum touch target 44 px |
| `SideNav` / `NavItem` | the student side menu, active item tinted | collapses into a drawer under 768 px |
| `TopBar` | search, cart, user chip | each part renders only if its data or flag exists (§5); no notifications bell |
| `PageHeader` | breadcrumb, back button, title, meta row | breadcrumbs from the route, never hard-coded |
| `ProgressBar` | course and lesson progress | `role="progressbar"` with `aria-valuenow`; label says what is measured (§5) |
| `Chip` / `Badge` | "Unit 1", "20 questions", score pills | tones: primary, accent, good, warn, bad |
| `ListRow` | lesson rows, "next up" rows, result rows | leading icon box, title, subtitle, trailing slot; a `done` state (check, strike-through) for the course to-do list once data PR D4 lands |
| `StatTile` | "lessons", "average" tiles | hidden when its value is unknown, never shown as 0 |
| `CourseCard` | course grid card | replaces `components/dashboard/CourseCard.tsx` under the switch |
| `EmptyState` | (not in the mockups) | icon, one line and one action; used whenever a list is empty |
| `Skeleton` | (not in the mockups) | loading state with the same shapes, so the layout does not jump; also shown while the switch waits for the config (§6.2) |

Every kit component gets a test that it renders in RTL and in LTR, and in light and in dark.

## 3. Screen inventory

### 3.1 Student app (phase 1)

Every route in `frontend/src/router/index.tsx`, and the mockup it follows. Screens without a mockup use the same
kit and spacing.

`ContentProtectionGuard` is mounted once for the whole app (`router/index.tsx`). It is active for a signed-in
**student** on every route outside its `PUBLIC` set (`/`, `/login`, `/register`, `/pending-approval`, `/terms`,
`/return-policy`, `/privacy`), and the `/courses/…` prefix adds its stricter content rules on top. Both stay as today.

| Route | Screen | Mockup | Gated by today |
|---|---|---|---|
| `/dashboard` | home | **Main** | `AuthGuard` |
| `/courses` | my courses | Main (course grid) | `AuthGuard` |
| `/courses/:courseId` | course detail / purchase | Course (content list) + Main card | `AuthGuard`; `useFlag('cart')` in `PurchasePanel` |
| `/courses/:courseId/modules/:moduleId` | module | Course (content list) | `AuthGuard` |
| `/courses/:courseId/lectures/:lectureId` | lecture | **Course** | `AuthGuard`; `useFeature('lecture_chapters')`, `useFeature('interactive_questions')` inside |
| `/courses/:courseId/documents/:documentId` | document viewer | Course (header + frame) | `AuthGuard` |
| `/courses/:courseId/assessments/:assessmentId` | exam start and the exam itself | **Exam** (start); in-exam screens use the kit | `AuthGuard` |
| `/results` | results | Main (results card, stat tiles) | `AuthGuard`; `FeatureGate` inside |
| `/cart` | cart | none | `FlagRoute flag="cart"` + `AuthGuard` |
| `/checkout` | checkout | none | `AuthGuard`; `useFlag('cart')` **inside the page** (no `FlagRoute`) |
| `/orders` | orders | none | `AuthGuard` |
| `/account` | account | none | `AuthGuard` |
| `/parent-dashboard` | parent home | Main (layout) | `FlagRoute flag="parent_dashboard"` + `ParentGuard` |
| `/login`, `/register`, `/pending-approval` | auth | none (card on the tinted page) | `PendingGuard` on `/login` and `/register`; `useFlag('parent_dashboard')` in `Login`; `registration_track_*` flags in `EducationTypeStep`; `/pending-approval` public |
| `/terms`, `/privacy`, `/return-policy`, `*` | legal, 404 | none | public |
| `/` | landing | **not in scope**: each client's own `clients/<slug>/Landing.tsx` | public |

The exact guard of each route is whatever `router/index.tsx` says today; the snapshot test of PR 1 (§4.6) records
it, and this table must agree with it.

### 3.2 Staff dashboard (phase 2)

**Look.**
- Light mode by default, with dark mode as an option (a toggle, remembered per browser). Today the dashboard is
  dark only (`dashboard/src/index.css`).
- The same two-colour tokens and contrast rules as §1. The dashboard already reads the same `brand.ts`, so its
  own colour variables are replaced by the derived tokens.
- The platform fonts of §1.1.
- It is behind its own server flag, `staff_ui_v2` (§6.2).

**Order** (owner's decision):

| # | Screen | Route (`dashboard/src/router/index.tsx`) | Mockup | Gated by today |
|---|---|---|---|---|
| 1 | **Lecture Studio** | `/studio/lectures/:lectureId` (and `/studio/lectures/new`) | **Studio** | `StudioRoute`: `FeatureRoute feature="lecture_studio"` + `RequireArea area="library"`; every studio API answers 404 without the feature |
| 2 | **Course builder** | `/courses/:courseId` (`CourseBuilderPage`; `/courses/:courseId/legacy` stays as it is) | **CourseBuilder** | `RequireArea area="courses"` + per-action `perm(...)` |
| 3 | **Staff home** | `/` (`OverviewPage`) | **StaffHome** | each block only for a role that may see it (`backend/dashboard_api/overview_views.py`) |
| 4 | the rest | courses list, library, question bank, assessments, exams, exam review, students, student profile, orders, staff, reports, behaviour, settings, login | none: the staff kit | their `RequireArea` areas, `FlagRoute flag="behavior_tracking"` on `/behavior` |

**Lecture Studio: video-editor layout.**

*Layout:*
- the video in the centre;
- the timeline below it, with a chapter track and a question track, zoom, and the playhead;
- the outline panel (chapters and questions in time order, "+ chapter", "+ question") on one side;
- the inspector (the selected chapter or question) on the other side;
- video settings and replace (today's `UploadPanel`) in a second tab next to "chapters and questions";
- a header with back, the lecture title, the save state, "preview as student" and publish.

*Every existing studio rule stays*, with its tests unchanged (`docs/design/interactive-lectures.md`):
- **Answers never reach a student before they submit.**
  - The student lecture payload is built from `{id, text, order}` only. `is_correct`, `correct*` and `feedback*`
    are never sent before submission.
  - The key-scan and mutation tests stay green.
  - The studio redesign changes only staff screens; it does not touch the student serializers.
- **Preview as student records nothing.** `PreviewQuestion` checks the answer locally against the staff payload,
  which staff already see, and posts no attempt.
- **Seeking is blocked past an unanswered checkpoint**: in the student player (`InteractiveLecturePlayer` `guard`)
  and in the studio preview (`StudioPlayer` `guard`), from the progress bar, keys, buttons and chapter clicks.
  - The block is always on; it is not a setting.
  - The mockup's per-question switch "can't move the video forward after this question" maps to the existing
    on-wrong policy: switch on means `retry` (retry until correct), off means `continue`. It never turns the block
    off.
- **Questions come from the bank.**
  - Placing a question picks a bank question, or writes a new one that stays in the bank. This is today's
    `QuestionEditor`, with its existing endpoints and permissions.
  - Editing a question's text and choices in the inspector edits that bank question through the existing
    question-bank endpoints, so it needs the same permission as the Question Bank page. Without it, the inspector
    shows the question read-only.
- **Chapters and questions stay inside their features**: the chapter track inside `FeatureGate lecture_chapters`,
  the question track inside `FeatureGate interactive_questions`.
- **Times**: whole seconds, validated on save, server errors shown per row.
- **Save and upload**: the existing stale-write protection and the upload, processing and polling flow stay as
  they are.

**Course builder: curriculum list + inspector** instead of admin-style forms.
- **Layout:**
  - a header with back, the course title, status and totals, "preview as student", save and publish;
  - tabs for content, details, price, students and statistics;
  - the curriculum (units with their lessons, files and exams: drag to reorder, "+ item", "+ unit");
  - an inspector for the selected item (type, title, description, video with "replace", "open in studio").
- **Gates:**
  - "Open in studio" keeps the studio's own gates (`lecture_studio` + the library area).
  - The students and statistics tabs show only for a staff member with the `students` / `reports` area, and only
    while the module behind them is on (`docs/design/all-modules-behind-flags.md`).
- **Saving** uses the existing course, module and item endpoints, with the existing per-action permissions. If the
  builder saves automatically, it calls those same endpoints and never one the staff member could not call by
  hand.
- **Data:** the mockup's per-lesson "free preview" switch needs data PR **D8**, and the per-lesson "lesson done
  button" switch belongs to **D4**. Each is hidden until its data PR lands.

**Staff home** shows only data the overview endpoint already returns, each block only for a role that may see
it, and nothing from a module that is off:
- **Today's numbers**: active students, new students, exam submissions, lectures started, revenue and paid orders
  this month.
- **The 14-day trend**: active students per day.
- **"Needs action"**: students waiting for approval, payment proofs to review, exam answers to grade, inactive
  students.
- **The activity feed.**
- **Nav badges** use the same counts.

Three mockup elements have no data today and stay hidden until data PR **D7**: the week-over-week changes
(arrows and %), the lecture views per day chart, and the completion % per course.

**Dialogs and layers** (demo feedback A, 2026-12-08):
- Every dialog, drawer and confirmation of the v2 shell is drawn in its **overlay layer**
  (`dashboard/src/components/OverlayLayer.tsx`), an element at the end of the shell's `.staff-v2` scope: same
  theme as the page, and never inside a sticky box of the page. A current (v1) dialog reused by a v2 screen
  (`Modal`, the confirmation prompt, the course builder's "Add to" and "Edit lecture") reads the redesign tokens
  there through `.staff-legacy-bridge` (`dashboard/src/styles/legacy-bridge.css`). With `staff_ui_v2` off, and on a
  screen kept in `LegacySurface`, dialogs render in place as before.
- **One layer order** (`dashboard/src/lib/layers.ts`), the only z-index source for v2 screens: table head < page
  header < drawer < modal < confirm < popover < toast. The table head sits under the page header because it
  sticks inside the table's own scroll box and must pass under the header when the page scrolls.

## 4. Must NOT change

Each redesign PR keeps these exactly, and its tests prove it.

### 4.1 The watermark on lectures and exams

Same content, same density, same behaviour. The one change is **where it is rendered**.

- **Text**: `frontend/src/lib/watermark.ts`, student name · phone · date.
- **Component**: `components/video/Watermark.tsx` (`MovingWatermark`). Every one of these stays as it is:
  - **Moving copy:**
    - it jumps every `intervalMs`: 3500 ms on lectures (the default) and 4500 ms on exams;
    - opacity 0.75, `text-white/60`, background `rgba(0,0,0,0.12)`, text shadows;
    - `text-sm md:text-base font-bold tracking-wider`.
  - **Tiled copy:**
    - 24 tiles, or 36 when `fixed` (exams use `fixed`, lectures do not);
    - `grid-cols-3`, `-inset-1/4`, `-rotate-[18deg]`, opacity 0.16, white text with a dark shadow.
  - **The layer itself:** `dir="ltr"`, `overflow-hidden`, `pointer-events-none`, `select-none`, copy blocked,
    `aria-hidden`.
  - **Tamper check**, as today:
    - Every second it checks only the moving copy: removed, `display:none`, `visibility:hidden`, or opacity
      below 0.15.
    - On lectures, `ProtectedPlayer` passes `onTamper`, which pauses the player.
    - Exams pass no `onTamper`, so there the check has no effect.
    - The redesign neither adds nor removes a tamper action.
- **Where it appears**: `ProtectedPlayer.tsx` (lectures) and `AssessmentPage.tsx` (exams).
- **The redesigned exam (`ui_v2`) on a phone (below 640 px)**; the current exam screen is placed as before: the moving copy rests off the exam's title and timer (the elements marked
  `data-watermark-clear`; `components/video/watermarkPlacement.ts`). Placement only: its look, interval and tamper check,
  and the tiled copy, are unchanged; with no free room it stays where the draw put it.
- **Exams: rendered at the top level of the page** (owner's decision).
  - The layer is rendered through a portal into `document.body` and covers the viewport, as `fixed` already means.
  - So no container in the new shell can clip it, or turn its `fixed` position into a box-relative one (a
    `transform`, `filter`, `backdrop-filter` or `contain` on an ancestor would).
  - It is above every page layer, including exam dialogs (`z-50`), which stay usable because the layer is
    `pointer-events-none`.
- **Lectures: stays inside the player, as today** (owner's decision after review).
  - The layer remains the `absolute inset-0` child of the player wrapper in `ProtectedPlayer`. That wrapper is the
    element that goes fullscreen through both paths: the standard `requestFullscreen` and the older Safari
    `webkitRequestFullscreen`. It is also the element `pseudoFull` makes `fixed`. So the watermark covers the video
    in every mode, with no remount, no gap when entering or leaving fullscreen, and no position to track.
  - A transform on an ancestor cannot clip an absolute child of the `relative` wrapper.
  - Its z-index is **raised above the player's controls bar and error overlay** (today `z-40`), so every player
    layer sits under it. The controls stay usable because the layer is `pointer-events-none`. This is the only
    change to the lecture watermark, and it makes protection stronger, not weaker.
- **Above both watermarks**: only the protection overlays (`ContentProtectionGuard` `z-[9998]`/`z-[9999]`,
  `DevtoolsGuard` `z-[9999]`).
- **The screenshot run checks the real position** in a browser (§6.1), and fails if a check fails.
  - **Exam**:
    - the layer's parent is `body`;
    - its bounding box covers the viewport;
    - its z-index is above every other overlapping element except the protection overlays.
  - **Lecture**: in the normal view, native fullscreen, the older Safari fullscreen path (emulated where the test
    browser lacks it) and `pseudoFull`:
    - **the watermark sits inside the player**: its parent is the player wrapper;
    - its box covers the player;
    - its z-index is above the controls bar and the error overlay.
  - **Both**:
    - computed `display`, `visibility` and opacity are unchanged;
    - the tiles are present in the screenshot;
    - entering and leaving fullscreen never triggers the tamper check.
- **The mockups show a simpler watermark** (phone and date only, a different grid). That is only an illustration;
  the real watermark keeps its content, density and settings above.

### 4.2 Content protection

These are kept unchanged:
- **`ContentProtectionGuard`**:
  - its `PUBLIC` route set;
  - the `/courses/` prefix rule;
  - it applies to signed-in **students** only;
  - its overlays.
- **`lib/contentProtection.ts`**: the blur shield (`installBlurShield`) and the screenshot-key handling.
- **`DevtoolsGuard`**.
- **The flags**: `content_protection`, `block_devtools`.
- **`ProtectedPlayer`**:
  - HLS and signed media;
  - fullscreen of the wrapper (not the bare video), and the `pseudoFull` fallback;
  - the `onContextMenu` / `onDragStart` blocks;
  - `controlsList="nodownload noremoteplayback noplaybackrate"`.
- **`InteractiveLecturePlayer`**: the seek `guard` (no forward seek past an unanswered question, none at all while
  the questions load) and the question overlay that blocks playback.
- **The PDF viewer** in `DocumentPage`.

The new player chrome (chapter chips, question markers on the timeline) lives inside the existing protected
player and adds no layer above the lecture watermark, whose z-index is set above every player layer (§4.1).

### 4.3 Every route

These keep their paths and guards: every path in `router/index.tsx`, the guards (`AuthGuard`, `PendingGuard`,
`ParentGuard`), and the two `FlagRoute`s (`cart` on `/cart`, `parent_dashboard` on `/parent-dashboard`).

### 4.4 Every API call

The RTK Query endpoints in `frontend/src/services/` are not changed, and each screen keeps the calls it makes
today:
- A screen may show less (for example a tile hidden when its data is missing).
- It never calls more or other endpoints.
- New data reaches a screen only through the separate data PRs of §5.
- Added by SEC-3 (server-side exam time limit): the exam screen calls `startAssessment`
  (`POST /api/courses/<c>/assessments/<id>/start/`) when the student starts, before `submitAssessment`. The v1
  screen does; any v2 exam screen must make the same call at the same moment.
  A timed exam opens only when that call is confirmed: its questions come with the answer (before it the server sends only
  their number, the marks and `has_speaking`). When it fails the student stays on the start screen and can try again.

### 4.5 Every permission, feature and flag check

These keep their key and their place, and the new version of a screen reads the same keys as the old one:
- **Flags (`useFlag`)**:
  - `cart` in `DashboardHeader`, `PurchasePanel` and `CheckoutPage`;
  - `parent_dashboard` in `Login`;
  - `registration_track_*` in `EducationTypeStep`;
  - `content_protection`, `block_devtools`;
  - `behavior_tracking` in `TrackerBridge`.
- **Features**: `useFeature`, `useFeatureState` (used by `FeatureRoute`), `FeatureGate`, `FeatureRoute`.
- **Route-level gates**: `FlagRoute`.
- **Behaviour tracking**: `TrackerBridge` and `useVideoTracking` run exactly as today.
- **Out of scope**: the landing page and its flag (`landing_new_year_promo` in `pages/landing/LandingPage.tsx`) are
  not touched by this plan.
- **Staff dashboard (phase 2)**, `dashboard/src/router/index.tsx`:
  - every `RequireArea` area on its route;
  - `StudioRoute` (`FeatureRoute feature="lecture_studio"` + `RequireArea area="library"`);
  - the `FlagRoute flag="behavior_tracking"` on `/behavior`;
  - the Library's studio entry points (`FeatureGate feature="lecture_studio"` and `perm("add")`);
  - each page's per-action permission checks (`perm(...)`).

A redesigned screen that moves a gated element moves its gate with it. This also covers PR 2 onward of
`docs/design/all-modules-behind-flags.md` when those land.

### 4.6 Proof in every PR

- **Routes:** a test lists every route path and its guards. Its snapshot is taken in PR 1 and never changes.
- **Keys, per place:** a test lists every feature and flag check as a **(key, file)** pair, not only as a set of
  keys, so a new screen that drops a check fails even while the old screen still has it.
  - A change to this snapshot is allowed only when the PR lists it in its description.
    - It is only an addition in every PR except the two cleanup PRs (13 and 21).
    - The planned additions are the `ui_v2` / `staff_ui_v2` reads and the new-screen files that repeat the old
      screen's keys.
    - The cleanup PRs remove the old screens' pairs and the switch reads, and list each removal.
  - The same snapshots (routes with their `RequireArea`, and (key, file) pairs) cover the staff dashboard from PR 14
    on.
  - `scripts/flags.py check` also stays green.
- **Same keys as the screen replaced:** for each redesigned screen, a test asserts that the new component reads
  exactly the same feature and flag keys as the old component it replaces.
- **Existing tests:** the watermark and protection tests run unchanged.
- **Real-browser check:** the screenshot run checks the watermark's real position (§4.1), because the test
  environment (jsdom) does not lay out or stack elements.

## 5. UI ideas that need data

The rule: **the UI never invents data.** If the data is missing, the element is hidden (not shown as 0 or as a
placeholder). New data comes in a separate, later backend PR with its own review (the data PRs D1–D6, §7).

| Mockup element | Data today | Plan |
|---|---|---|
| **Weekly goal** ("3 of 5 lessons this week" + bar) | none | Hidden until **D2**: a default weekly number per course, set by the teacher in the course form; progress counts lessons marked done this week (D4), or opened this week until D4 lands |
| **Lesson done** ("خلّصت الدرس") and the course to-do list | none: only "opened" exists (`LectureProgress`) | **D4**: the student marks a lesson done with a button on the lecture page. The mark is stored per student and lesson. The course-content sidebar works like a to-do list: done items show a check and a strike-through. Course progress and "lessons completed" use these marks. **Until D4, the label is "opened"** |
| **Watched %** | none per lesson | **D6** (later): the platform records how much of each video was actually watched. Staff reports show both side by side ("marked done" and "watched X%"); this is the one staff-side change in this plan, and it belongs to that data PR |
| **Study time** tile ("9.5 h") | `watch_time_minutes` comes from behaviour-tracking **video events** (`BehaviorEvent` pause / complete durations), so it exists only where `behavior_tracking` (later the `student_tracking` key) is on | Shown only when the tracking module is on and the value is present; otherwise the tile is hidden |
| **Lessons count** tile ("14") | `lectures_watched` in `/api/students/me/overview/` merges `LectureProgress` with tracker page views: lectures **opened**, not finished | Shown as "lessons opened" until D4, then as "lessons completed" from the marks |
| **Course progress %** on cards and the lecture header | `completion_pct` per course: opened ÷ total | Shown, labelled as above; switches to marks with D4 |
| **Latest results** card | `latest_results` is in `/api/students/me/overview/` (the home call) | Shown on the home page |
| **Average grade** tile | `avg_pct` is only in the results endpoint's `overview`, which the home page does not call | Shown on `/results` (which already calls it). On the home page it is hidden until **D3** adds it to the overview: no extra call (§4.4) |
| **"Continue" hero button** | `last_accessed` per course exists in the overview; the last lecture is not in any API | Phase 1: links to the course with the latest `last_accessed`. A lecture-level "continue" comes with **D3** |
| **"Next up" / "required from you"** list | none: no student API gives the next unopened lecture or the assessments not yet attempted, and assessments have no closing time | Hidden until **D3** (next lecture per course, assessments not yet attempted, in the overview); grouping by "today / this week / ends at" needs **D1** |
| **Exam start**: questions, duration | `question_count`, `time_limit` exist | Shown |
| **Exam start**: attempts allowed, pass mark, closing time | none of the three exists | Hidden until **D1** (owner's decision: real closing times, attempt limits and pass marks) |
| **Lecture**: minutes, chapters, in-video questions | `duration`, chapters (`lecture_chapters`), checkpoints (`interactive_questions`) exist | Shown, each inside its existing feature check |
| **Lecture**: "you will learn" bullets | none: only `description` | The description is shown. A list field is data PR **D5**, only if the owner asks for it later |
| **Search** in the top bar | no search endpoint | Searches the student's own courses and lessons only, filtering what the page already loaded. No server search |
| **Notifications** bell | none (commented out in `DashboardHeader.tsx`) | Left out until real notifications exist |
| **Student chip** (name, grade) | in the profile already loaded | Shown |

## 6. Rollout

### 6.1 How the owner reviews each PR visually

Each UI PR includes a **screenshot set** made by a script added in PR 2 (`scripts/ui-shots`). It builds the
student app with fixture data (no server, no real accounts) and captures every changed screen in a real
(headless) browser, in every combination of:

- **mode**: light, dark;
- **language**: Arabic RTL, English LTR;
- **width**: phone (390 px), desktop (1440 px);
- **colour pair**: two test pairs that belong to no client:
  - the template's own colours (`clients/_template/brand.ts`);
  - a "stress" pair with a very light primary and a dark accent, which exercises the contrast fallback of §1.3.

That is 16 images per screen, attached to the PR as a CI artifact and linked in the PR body. In the same run, the
script checks the watermark's real position on the lecture and exam screens, in the normal view, native
fullscreen, the older Safari fullscreen path and `pseudoFull` (§4.1), and fails the run if a check fails.

For the staff dashboard (phase 2) the same script shoots light mode (the default) and dark mode, Arabic and
English, desktop (1440 px) and tablet (1024 px), with the same two test colour pairs.

The owner approves the look on the PR; the writer never decides a visual question alone. The fixture data is made
up and marked as such; it is never shown in the app.

### 6.2 How a client receives it only after approving

| Option | How | For | Against |
|---|---|---|---|
| A. Release timing | merge to main; a client does not deploy the release until it approves | no extra code | every other fix for that client waits too |
| B. Build-time switch in `brand.ts` | each client's build picks old or new screens | nothing new on the server | a rebuild and redeploy to switch or roll back |
| **C. Runtime server flag `ui_v2`** (chosen) | a new flag in `backend/core/flags.py`, **default off**, set per server in the client config | releases keep flowing; switching on or rolling back is a config change with no rebuild | both screen sets live side by side until the cleanup PR |

**Decision: C** (owner, 2026-12-06).
- This is a plain server flag, not a signed feature. It only chooses which screens draw the page, and every
  endpoint keeps its own checks on the server, so it cannot switch on anything a client pays for.
- **Wait for the config.** Until `/api/client-config/` has answered, the app shows the loading skeleton. It never
  shows the old screens first and then swaps to the new ones.
- **If the config request fails**, the flags fall back to their registry defaults (`lib/flags.ts`). `ui_v2` is
  then off and the old screens show; the skeleton never waits forever.
- **Chosen once, above the shell.**
  - One `UiVersion` provider at the router root reads `ui_v2` once the config has loaded. It passes the value to
    the shell (side nav, top bar) and to every screen; no screen or shell part reads the flag on its own.
  - While a lecture or exam route is open, the provider keeps its value even if the flag or the config changes.
  - It takes the new value only on navigation to a route that is neither a lecture nor an exam.
  - So the nav, the top bar and the screen never swap mid-lecture or mid-exam, and the exam state, timer and
    player are never remounted.
- **Rollback limit, stated plainly.** Turning `ui_v2` off reaches an open lecture or exam only when the student
  leaves it or reloads the page. That is the price of never swapping mid-exam.
- The existing client keeps its flag off and behaves exactly as today through every release, until it approves.
  The owner then switches it on in that server's config; switching it off brings back the old screens with no
  rebuild.
- The old screens are deleted only in the cleanup PR (PR 13), after every client is on `ui_v2`.
- **Staff dashboard**:
  - It gets its own server flag, `staff_ui_v2` (default off), with the same rules: wait for the config, chosen once
    above the shell, and fixed while the studio or the course builder is open.
  - So the staff look can be approved separately from the student look.
  - Its old screens go in PR 21.

## 7. PR split

Each PR is one task and keeps §4. UI PRs 4 to 12 and 15 to 20 come with the screenshot set (§6.1).

**Phase 1: student app**

| # | PR | Contents |
|---|---|---|
| 0 | this document | design only |
| 1 | invariants | route and guard snapshot; (key, file) snapshot of every feature and flag check; watermark and protection assertions (§4.6); no visual change |
| 2 | switch + screenshots | the `ui_v2` server flag (default off) and the `UiVersion` provider above the shell: it waits for the config, falls back to off, and keeps its value while a lecture or exam is open; the `scripts/ui-shots` harness with fixtures and the watermark position checks |
| 3 | watermark layering | exam layer through a portal into `body`; lecture layer stays in the player wrapper with its z-index above the controls; same content and settings; position checks (including the older Safari fullscreen path) green in the screenshot run |
| 4 | tokens and fonts | `tokens.css`, contrast computation in the brand plugin with unit tests, dark values, the two platform fonts; old screens untouched |
| 5 | kit | §2.2 components with their tests; not used by any screen yet |
| 6 | shell | new side nav and top bar under `ui_v2` |
| 7 | home | `/dashboard` per Main, with existing data only (§5) |
| 8 | courses | `/courses`, course detail, module |
| 9 | lecture | lecture page per Course; watermark and protection tests unchanged |
| 10 | exam | exam start per Exam, and the in-exam screens; watermark tests unchanged |
| 11 | results and shop | `/results`, cart, checkout, orders |
| 12 | the rest | account, parent home, auth, pending approval, legal, 404 |
| 13 | cleanup | after every client is on `ui_v2`: delete the old screens and the flag, and drop `secondary`, `theme` and `fonts` from the brand type |

**Phase 2: staff dashboard** (order decided by the owner: studio, course builder, staff home)

| # | PR | Contents |
|---|---|---|
| 14 | staff switch, tokens and snapshots | `staff_ui_v2` flag (default off) and its provider; light (default) and dark tokens from the same two colours and fonts; a light/dark toggle; staff route + `RequireArea` and (key, file) snapshots; staff screenshots |
| 15 | staff kit and shell | staff side nav and top bar, inspector panel, tabs, tables, form fields; nav badges only from existing counts |
| 16 | Lecture Studio | the video-editor layout of §3.2; every studio rule kept, with its tests unchanged |
| 17 | course builder | curriculum list + inspector instead of admin-style forms (§3.2) |
| 18 | staff home | `/` overview per StaffHome, with existing data only (§3.2) |
| 19–20 | the remaining staff pages | restyled with the staff kit, one or two areas per PR, listed when phase 2 starts |
| 21 | staff cleanup | after every client is on `staff_ui_v2`: delete the old staff screens and the flag |

**Data PRs** are separate, each with a backend change, its staff input where needed, and then the student element
that uses it:
- **D1** exam closing time, attempt limit and pass mark;
- **D2** weekly goal: a default number per course, set by the teacher;
- **D3** overview additions: last lecture, next unopened lecture per course, assessments not yet attempted, average
  grade;
- **D4** "lesson done" marks, the to-do list in the course sidebar, and progress from the marks;
- **D5** "you will learn" list, only if the owner asks for it later;
- **D6** watched % per lesson, shown next to "marked done" in the staff reports;
- **D7** staff overview additions: week-over-week changes, lecture views per day, completion per course (§3.2);
- **D8** free preview per lesson (today only a whole course is free, by price).

## 8. Decisions (owner, 2026-12-06)

| # | Question | Decision |
|---|---|---|
| 1 | Fonts | Alexandria + IBM Plex Sans Arabic are the default fonts for every client (§1.1) |
| 2 | Colours | Exactly two colours per client; the third colour and the advanced overrides are dropped (§1.1) |
| 3 | Delivery | Per-server `ui_v2` switch. The app waits for the config, and the choice stays fixed while a lecture or exam is open (§6.2) |
| 4 | Too-light colours | Darkened automatically, only where used as text (§1.3) |
| 5 | Weekly goal | A default number set by the teacher per course (D2) |
| 6 | Exams | Real closing times, attempt limits and pass marks, as separate data PRs (D1) |
| 7 | Lesson completion | A "خلّصت الدرس" mark, a to-do style sidebar, and progress from the marks (D4). Watched % recorded later (D6); staff reports show both. Labelled "opened" until D4 |
| 8 | Notifications | No bell until real notifications exist |
| 9 | Search | The student's own courses and lessons only |
| 10 | Staff dashboard | Changed later the same day: **phase 2** of this plan. Light mode by default, dark mode as an option, same two-colour tokens. Order: Lecture Studio, then the course builder, then staff home (§3.2) |

No open questions remain for this design.
