# ui-shots: screenshot set for redesign PRs

`docs/design/redesign.md` §6.1. Builds an app for the neutral template client, answers its API from made-up
fixtures (`fixtures.mjs`), and shoots every screen in light/dark × Arabic RTL/English LTR × phone 390 px/desktop
1440 px (staff: tablet 1024 px/desktop) × two colour pairs that belong to no client:

- **template**: the template client's own colours (`clients/_template/brand.ts`);
- **stress**: a very light primary and a dark accent, injected over the same build with the contrast values
  computed by `clients/brand-colors.ts` (the code the brand plugin runs), so the contrast fallback is exercised.

```bash
node scripts/ui-shots/run.mjs --app student --build --out /tmp/shots            # every student screen
node scripts/ui-shots/run.mjs --app student --dist /tmp/shots/dist-student --screens home --out /tmp/shots
```

Needs Node 24 (or 22.18+) and Chrome/Chromium (`CHROME_PATH` if it is not in a standard place). CI runs it as the
"ui screenshots (student)" and "ui screenshots (dashboard)" jobs and attaches the images as the `ui-shots-student`
and `ui-shots-dashboard` artifacts. **PR screenshots come from these artifacts**: link the run's artifact in the
PR body. Run it locally only for a single quick shot while debugging one screen (`--screens <name>`).

**Adding a screen** (in the PR that redesigns it): add it to `SCREENS` with the path and a `ready` selector, add
the fixtures its API calls need (the run lists every API path that had none), and set `watermark: 'lecture'` or
`'exam'` on lecture and exam screens: `checks.mjs` then verifies the watermark's real position, density and
stacking in the browser, and the run fails if a check fails. A screen whose state needs a click (the exam in
progress, for example) sets `before: { script, ready }`; a screen may also set `click` (a selector clicked once
the screen is ready) to shoot a state such as a selected item. A screen may set `widths` (for example `[390, 1440]`) to be
shot at other widths than the app's defaults; `--widths` overrides it.

Lecture screens are also checked in native fullscreen, the older Safari `webkitRequestFullscreen` path (emulated
over the real fullscreen) and the player's pseudo-fullscreen, each entered with the player's own "f" key; the run
saves one image per path (`lecture-fullscreen__…`, `lecture-webkitfullscreen__…`, `lecture-pseudofullscreen__…`)
and fails if the layer moves, is remounted, or the tamper check fires. Headless Chrome needs the fullscreen
permission granted and allows one element fullscreen per process, so each native path runs in a Chrome of its own.
The lecture's "video" is a silent fixture file the script serves (`MEDIA` in `fixtures.mjs`): no real media.

**Content-Security-Policy.** Every page is served with the app's enforcing policy, read from its nginx site template
(`deploy/nginx/frontend.conf` or `dashboard.conf`, `$csp_api` = the script's own server, `$csp_media` and `$csp_errors`
empty as with `MEDIA_BACKEND=local` and no error reporting). Any CSP violation Chrome logs (a blocked script, style, font, image, frame, request or
worker) is a page error and fails the screen. The errors are read once more after the screenshot and the checks, so a
late violation or exception (during the final paint) fails the screen as well. A screen that needs a new source fails here first: add the source to
the template (and `docs/CONTENT_SECURITY_POLICY.md`), not to the script.

## Flags-off shots (`--ui v1`): what existing clients see

Every existing client runs with `ui_v2` and `staff_ui_v2` off. `--ui v1` shoots those current screens
(`SCREENS_V1` in `fixtures.mjs`): the fixture client config answers both flags `false` (`FLAGS_V1`), everything
else is the same fixtures. Differences from the redesign run, to keep CI time down:

- one colour pair, the template's (the stress pair exercises the redesign's contrast fallback);
- both languages and both widths; light and dark for the student app, light only for the staff app (the current
  staff app has one theme);
- the clock is pinned: the fixtures and the page's `Date` run from the fixtures' date (`NOW`), so dates and
  "x minutes ago" read the same on every run, whatever the day;
- also for repeatable shots: the watermark's moving copy is held at its starting place (still shown; it otherwise
  jumps to a random place every few seconds) and endless animations (spinners) are held at their first frame;
- a `ready` selector plus, where the current screen has no data attribute to wait for, `text`: a fixture string
  that must be on the page (the data has loaded, not just the frame);
- a screen is ready only once `/api/client-config/` has answered (the flags chose the screen); a screen that never
  asks for it (the staff sign-in) sets `config: false`;
- the run fails if any redesign root (`data-ui="v2"`, `data-staff-ui="v2"`, `data-screen="…-v2"`) is on the
  page: the flags-off run must draw the current screens.

The lecture and exam screens run the watermark checks (`watermark: 'lecture' | 'exam'`, lecture fullscreen paths
included) with the current layering (`checks.mjs`, layering `'v1'`): one layer, visible, 24/36 tiles, covering
the player / the visible screen, at z-30 and (exam) not moved to `body`. The redesign-only rules (§4.1: the exam
layer a child of `body` above every page layer, the lecture layer above every player layer) are not asked of the
current screens. A PR that changes a current screen on purpose adds or updates its entry in
`SCREENS_V1`; a v1 screen that calls a new API path gets a fixture, never an app change.

```bash
node scripts/ui-shots/run.mjs --app student --ui v1 --build --out /tmp/shots-v1 --screens home
```

CI attaches them as `ui-shots-student-v1` and `ui-shots-dashboard-v1` (jobs "ui screenshots (student, flags
off)" and "ui screenshots (dashboard, flags off)") on every PR, on main and on every release tag, kept 90 days
(GitHub's maximum for a public repository).

## Proof against the previous release: `compare.mjs`

Needs Node 22.2 or newer (`zlib.crc32`).

```bash
node scripts/ui-shots/compare.mjs <old-dir> <new-dir> --out compare.md --diff <diff-dir>
```

Lists the shots (and screens) added, removed and changed between two folders. Same bytes = unchanged; otherwise
both PNGs are decoded (Node's zlib, no dependency) and compared pixel by pixel; a pixel counts when a channel
moved more than `--tolerance` (default 8 of 255). `--diff` writes each changed shot with the changed pixels in
red. Two runs of the same build were checked to match, all but one shot byte for byte and every shot but one pixel
for pixel within the tolerance. The known exception: `pending__*` (the pending-approval screen), whose small badge
pulses through a script-driven animation that cannot be held: a change of about 0.1 % in a box of about 28 px
around the badge is that pulse, not a screen change. Anything else changed means a changed screen, fixture or
runner. Limits: it finds a change, not whether it is right (look at the changed pairs); a change under the tolerance
is not reported; a fixture or runner change between the two releases also shows as changed screens. The release
steps (which runs to download, where the result goes) are in `docs/RELEASES.md`, "Cutting a release".

Fixture data is invented ("Fixture …" names, `0100000000x` phones). Never put real data here.
