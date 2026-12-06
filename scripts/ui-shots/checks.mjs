/**
 * Watermark position checks, run inside the page by run.mjs (docs/design/redesign.md §4.1). Each returns a
 * list of failures (empty = pass). They locate the watermark by what it is, not by a test id: the layer that is
 * aria-hidden, dir="ltr", pointer-events-none and z-30 and holds the tiled copy.
 */

/** Source of a function evaluated in the page: returns { failures: string[] }. */
export const WATERMARK_CHECK = String.raw`(kind) => {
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
  if (kind === 'exam') {
    if (tiles !== 36) failures.push('exam tiles: ' + tiles + ' (expected 36)')
    if (wm.parentElement !== document.body) failures.push('exam layer parent is ' + wm.parentElement?.tagName + ', expected BODY')
    if (!covers({ left: 0, top: 0, right: innerWidth, bottom: innerHeight })) failures.push('exam layer does not cover the viewport')
    for (const el of overlapping) if ((Number(getComputedStyle(el).zIndex) || 0) >= z) failures.push('above the exam layer: ' + el.tagName + '.' + el.className)
  } else {
    if (tiles !== 24) failures.push('lecture tiles: ' + tiles + ' (expected 24)')
    const player = wm.parentElement
    if (!player || !player.querySelector('video, iframe')) failures.push('lecture layer is not inside the player wrapper')
    else {
      if (!covers(player.getBoundingClientRect())) failures.push('lecture layer does not cover the player')
      for (const el of player.children) {
        if (el === wm) continue
        const ez = Number(getComputedStyle(el).zIndex) || 0
        if (ez >= z) failures.push('player layer above the watermark: z=' + ez + ' ' + el.className.slice(0, 60))
      }
    }
  }
  return { failures }
}`
