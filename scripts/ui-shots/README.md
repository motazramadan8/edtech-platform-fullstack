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
the screen is ready) to shoot a state such as a selected item.

Lecture screens are also checked in native fullscreen, the older Safari `webkitRequestFullscreen` path (emulated
over the real fullscreen) and the player's pseudo-fullscreen, each entered with the player's own "f" key; the run
saves one image per path (`lecture-fullscreen__…`, `lecture-webkitfullscreen__…`, `lecture-pseudofullscreen__…`)
and fails if the layer moves, is remounted, or the tamper check fires. Headless Chrome needs the fullscreen
permission granted and allows one element fullscreen per process, so each native path runs in a Chrome of its own.
The lecture's "video" is a silent fixture file the script serves (`MEDIA` in `fixtures.mjs`): no real media.

Fixture data is invented ("Fixture …" names, `0100000000x` phones). Never put real data here.
