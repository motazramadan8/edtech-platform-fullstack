# Design: student app redesign

Status: approved direction, with the owner's decisions of 2026-12-06 folded in (§8). Docs only: nothing here
changes code.

The owner approved four reference mockups (Main, Course, Exam, and the Main screen again in a second teacher's
colours). They are kept outside this repository and are **visual reference only**: no client name, logo, colour
or text from them is copied into the repo, and none of their data is real. This document turns them into a plan
that every client can use with its own two colours.

Scope: the **student app** (`frontend/`). The staff dashboard stays as it is; a redesign of it may come later,
under its own plan.

Principle: **the redesign changes how screens look, never what they do.** Routes, API calls, permission checks,
feature and flag checks, content protection and the watermark stay exactly as they are (§4). The one deliberate
change is where the watermark is rendered: it moves to the top level of the page so nothing can clip or cover it
(§4.1).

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
| Watermark layer | `frontend/src/components/video/Watermark.tsx` | same component, rendered at the top level of the page (§4.1) |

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

Every route in `frontend/src/router/index.tsx`, and the mockup it follows. Screens without a mockup use the same
kit and spacing. `ContentProtectionGuard` covers every `/courses/…` route for a signed-in student, as today.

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
| `/terms`, `/return-policy`, `*` | legal, 404 | none | public |
| `/` | landing | **not in scope**: each client's own `clients/<slug>/Landing.tsx` | public |

The exact guard of each route is whatever `router/index.tsx` says today; the snapshot test of PR 1 (§4.6) records
it, and this table must agree with it.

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
- **Rendered at the top level of the page** (owner's decision), so no container in the new shell can clip it or
  turn its `fixed` position into a box-relative one (a `transform`, `filter`, `backdrop-filter` or `contain` on an
  ancestor would):
  - **Exams**: the layer is rendered through a portal into `document.body`, covering the viewport, as `fixed`
    already means.
  - **Lectures**: the layer is rendered through a portal into `document.body` and positioned over the player's
    real box. A `ResizeObserver` and scroll listener keep that box current, so the layer follows the player.
  - **Fullscreen lectures**: the browser shows only the fullscreen element, so the portal target becomes
    `document.fullscreenElement` (the player wrapper) and the layer covers it.
  - **The fallback fullscreen** (`pseudoFull`, `z-[100]`): the layer covers the viewport above it.
  - **Layering**:
    - The watermark layer is above every page and player layer: the video, question overlay, controls bar and
      error overlay (today up to `z-40` inside the player), and `pseudoFull`.
    - Only the protection overlays (`ContentProtectionGuard` `z-[9998]`/`z-[9999]`, `DevtoolsGuard` `z-[9999]`)
      stay above it.
    - Because the layer is `pointer-events-none`, the controls under it stay usable.
    - The watermark now also shows over the controls bar. This is the only visible difference, and it makes
      protection stronger, not weaker.
  - **The screenshot run checks its real position** in a browser (§6.1). For the lecture and the exam screen, in
    every combination including fullscreen and `pseudoFull`:
    - the layer's bounding box covers the player box (lecture) or the viewport (exam);
    - its parent is `body` (or the fullscreen element);
    - its computed `display`, `visibility` and opacity are unchanged;
    - its z-index is above every other element that overlaps it, except the protection overlays;
    - the tiles are present in the screenshot.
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
player. It adds no layer above `z-30` except where the existing controls and overlays already are, and none
above the top-level watermark.

### 4.3 Every route

These keep their paths and guards: every path in `router/index.tsx`, the guards (`AuthGuard`, `PendingGuard`,
`ParentGuard`), and the two `FlagRoute`s (`cart` on `/cart`, `parent_dashboard` on `/parent-dashboard`).

### 4.4 Every API call

The RTK Query endpoints in `frontend/src/services/` are not changed, and each screen keeps the calls it makes
today:
- A screen may show less (for example a tile hidden when its data is missing).
- It never calls more or other endpoints.
- New data reaches a screen only through the separate data PRs of §5.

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

A redesigned screen that moves a gated element moves its gate with it. This also covers PR 2 onward of
`docs/design/all-modules-behind-flags.md` when those land.

### 4.6 Proof in every PR

- **Routes:** a test lists every route path and its guards. Its snapshot is taken in PR 1 and never changes.
- **Keys, per place:** a test lists every feature and flag check as a **(key, file)** pair, not only as a set of
  keys, so a new screen that drops a check fails even while the old screen still has it.
  - A change to this snapshot is allowed only when the PR lists it in its description, and only as an addition.
    The planned additions are the `ui_v2` reads of PR 2 and the new-screen files that repeat the old screen's keys.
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
script checks the watermark's real position on the lecture and exam screens, including fullscreen and
`pseudoFull` (§4.1), and fails the run if a check fails.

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
- **Fixed while a lecture or exam is open.** The choice is read once when a lecture or exam screen mounts and
  kept for as long as it stays open. A later flag change or config reload never swaps the screen mid-lecture or
  mid-exam, so the exam state, timer and player are never remounted. The next screen the student opens uses the
  new value.
- The existing client keeps its flag off and behaves exactly as today through every release, until it approves.
  The owner then switches it on in that server's config; switching it off brings back the old screens with no
  rebuild.
- The old screens are deleted only in the cleanup PR (PR 13), after every client is on `ui_v2`.

## 7. PR split

Each PR is one task and keeps §4. UI PRs 4 to 12 come with the screenshot set (§6.1).

| # | PR | Contents |
|---|---|---|
| 0 | this document | design only |
| 1 | invariants | route and guard snapshot; (key, file) snapshot of every feature and flag check; watermark and protection assertions (§4.6); no visual change |
| 2 | switch + screenshots | the `ui_v2` server flag (default off), waiting for the config, the choice fixed while a lecture or exam is open; the `scripts/ui-shots` harness with fixtures and the watermark position checks |
| 3 | watermark at top level | the portal rendering of §4.1 (body, the player box, fullscreen element), with the same content and settings; position checks green in the screenshot run |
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

**Data PRs** are separate, each with a backend change, its staff input where needed, and then the student element
that uses it:
- **D1** exam closing time, attempt limit and pass mark;
- **D2** weekly goal: a default number per course, set by the teacher;
- **D3** overview additions: last lecture, next unopened lecture per course, assessments not yet attempted, average
  grade;
- **D4** "lesson done" marks, the to-do list in the course sidebar, and progress from the marks;
- **D5** "you will learn" list, only if the owner asks for it later;
- **D6** watched % per lesson, shown next to "marked done" in the staff reports.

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
| 10 | Staff dashboard | Out of scope; it stays as it is and may come later |

No open questions remain for this design.
