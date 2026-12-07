/**
 * Watermark position checks, run inside the page by run.mjs (docs/design/redesign.md §4.1). Each returns a
 * list of failures (empty = pass). They locate the watermark by what it is, not by a test id: the layer that is
 * aria-hidden, dir="ltr", pointer-events-none and z-30 and holds the tiled copy.
 */

/**
 * Source of a function evaluated in the page: returns { failures: string[] }. `layering` is the screen set:
 * 'v2' (default) checks the redesign's layering (§4.1: the exam layer at the top level of the page above every
 * page layer, the lecture layer above every player layer); 'v1' (the flags-off run) checks that the current
 * screens keep the layering they always had: z-30, the exam layer inside the page, the lecture layer a child of
 * the player wrapper. Both check the count, visibility, tile density and coverage.
 */
export const WATERMARK_CHECK = String.raw`(kind, layering = 'v2') => {
  const failures = []
  const layers = [...document.querySelectorAll('div[aria-hidden][dir="ltr"]')].filter((el) =>
    el.className.includes('pointer-events-none') && el.querySelector('.grid-cols-3'))
  if (layers.length !== 1) return { failures: ['expected exactly one watermark layer, found ' + layers.length] }
  const wm = layers[0]
  const cs = getComputedStyle(wm)
  if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 1) failures.push('layer hidden or faded: ' + cs.display + '/' + cs.visibility + '/' + cs.opacity)
  const tiles = wm.querySelectorAll('.grid-cols-3 > span').length
  const rect = wm.getBoundingClientRect()
  const covers = (r) => rect.left <= r.left + 1 && rect.top <= r.top + 1 && rect.right >= r.right - 1 && rect.bottom >= r.bottom - 1
  const z = Number(cs.zIndex) || 0
  const protection = (el) => /z-\[999[89]\]/.test(el.className || '')
  const overlapping = [...document.body.querySelectorAll('*')].filter((el) => {
    if (el === wm || wm.contains(el) || el.contains(wm) || protection(el)) return false
    const s = getComputedStyle(el)
    if (s.position === 'static' || s.zIndex === 'auto') return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && r.left < rect.right && r.right > rect.left && r.top < rect.bottom && r.bottom > rect.top
  })
  if (layering === 'v1') {
    if (z !== 30) failures.push('flags-off layer z-index ' + z + ' (expected 30, the current layering)')
    if (kind === 'exam' && wm.parentElement === document.body) failures.push('flags-off exam layer moved to BODY (the redesign layering)')
  }
  if (kind === 'exam') {
    if (tiles !== 36) failures.push('exam tiles: ' + tiles + ' (expected 36)')
    // v1: the visible part of the screen (a current screen that is wider than a phone widens the layout viewport,
    // innerWidth, past what the phone shows); v2: the layout viewport, as always
    const vv = window.visualViewport
    const view = layering === 'v1' && vv
      ? { left: vv.offsetLeft, top: vv.offsetTop, right: vv.offsetLeft + vv.width, bottom: vv.offsetTop + vv.height }
      : { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    if (!covers(view)) failures.push('exam layer does not cover the viewport: ' + [rect.left, rect.top, rect.right, rect.bottom].map(Math.round).join(',') + ' in ' + [view.left, view.top, view.right, view.bottom].map(Math.round).join(','))
    if (layering !== 'v1') {
      if (wm.parentElement !== document.body) failures.push('exam layer parent is ' + wm.parentElement?.tagName + ', expected BODY')
      for (const el of overlapping) if ((Number(getComputedStyle(el).zIndex) || 0) >= z) failures.push('above the exam layer: ' + el.tagName + '.' + el.className)
    }
  } else {
    if (tiles !== 24) failures.push('lecture tiles: ' + tiles + ' (expected 24)')
    const player = wm.parentElement
    if (!player || !player.querySelector('video, iframe')) failures.push('lecture layer is not inside the player wrapper')
    else {
      if (!covers(player.getBoundingClientRect())) failures.push('lecture layer does not cover the player')
      if (layering !== 'v1') for (const el of player.children) {
        if (el === wm) continue
        const ez = Number(getComputedStyle(el).zIndex) || 0
        if (ez >= z) failures.push('player layer above the watermark: z=' + ez + ' ' + el.className.slice(0, 60))
      }
    }
  }
  return { failures }
}`

/**
 * Lecture fullscreen paths (§4.1). run.mjs runs `setup` in the page, then presses the player's own "f" key as real
 * (trusted) keyboard input, so the player's real toggle runs, then `entered`; to leave it presses "f" again and
 * runs `left`. Each is a function source returning true or a failure text.
 * - fullscreen: the standard requestFullscreen on the player wrapper;
 * - webkitfullscreen: the older Safari path, emulated: requestFullscreen hidden on the wrapper and
 *   webkitRequestFullscreen forwarding to the browser's real fullscreen, so the player takes that branch;
 * - pseudofullscreen: neither available (iPhone), so the player fills the viewport itself (`pseudoFull`).
 * `native` paths use the browser's real element fullscreen (run.mjs gives each a Chrome of its own).
 */
const PLAYER = String.raw`const wm = [...document.querySelectorAll('div[aria-hidden][dir="ltr"]')].find((el) => el.querySelector('.grid-cols-3'));
  const player = wm && wm.parentElement;
  if (!player) return 'no player wrapper';
  const until = async (ok) => { for (let i = 0; i < 40 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); return ok() };
  const isFixed = () => getComputedStyle(player).position === 'fixed';`

const fsName = String.raw`(document.fullscreenElement ? document.fullscreenElement.tagName : 'none')`
const cleanup = String.raw`delete player.requestFullscreen; delete player.webkitRequestFullscreen;`

export const FULLSCREEN_MODES = [
  {
    name: 'fullscreen',
    native: true,
    setup: String.raw`() => { ${PLAYER} player.focus(); return document.activeElement === player || 'the player did not take focus' }`,
    entered: String.raw`async () => { ${PLAYER} return (await until(() => document.fullscreenElement === player)) || 'fullscreen element: ' + ${fsName} }`,
    left: String.raw`async () => { ${PLAYER} return (await until(() => !document.fullscreenElement)) || 'still fullscreen' }`,
  },
  {
    name: 'webkitfullscreen',
    native: true,
    setup: String.raw`() => { ${PLAYER}
      const native = Element.prototype.requestFullscreen;
      Object.defineProperty(player, 'requestFullscreen', { configurable: true, value: undefined });
      Object.defineProperty(player, 'webkitRequestFullscreen', { configurable: true, value: function () { window.__uiShotsWebkit = true; native.call(this) } });
      window.__uiShotsWebkit = false;
      player.focus(); return document.activeElement === player || 'the player did not take focus' }`,
    entered: String.raw`async () => { ${PLAYER}
      if (!window.__uiShotsWebkit) return 'the player did not take the webkitRequestFullscreen path';
      return (await until(() => document.fullscreenElement === player)) || 'fullscreen element: ' + ${fsName} }`,
    left: String.raw`async () => { ${PLAYER} const ok = await until(() => !document.fullscreenElement); ${cleanup} return ok || 'still fullscreen' }`,
  },
  {
    name: 'pseudofullscreen',
    native: false,
    setup: String.raw`() => { ${PLAYER}
      Object.defineProperty(player, 'requestFullscreen', { configurable: true, value: undefined });
      Object.defineProperty(player, 'webkitRequestFullscreen', { configurable: true, value: undefined });
      player.focus(); return document.activeElement === player || 'the player did not take focus' }`,
    entered: String.raw`async () => { ${PLAYER} return (await until(isFixed)) || 'the player did not switch to pseudo-fullscreen' }`,
    left: String.raw`async () => { ${PLAYER} const ok = await until(() => !isFixed()); ${cleanup} return ok || 'still pseudo-fullscreen' }`,
  },
]

/** The tamper overlay (player.tampered, either language) must never appear: { failures: string[] }. */
export const TAMPER_CHECK = String.raw`(texts) => {
  const body = document.body.innerText;
  return { failures: texts.some((t) => t && body.includes(t)) ? ['the tamper check fired (playback stopped)'] : [] }
}`
