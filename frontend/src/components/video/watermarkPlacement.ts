/**
 * Where the redesigned exam's moving watermark may rest on a phone: off the elements marked `data-watermark-clear`
 * (the exam's title and timer), which it is wide enough to hide there. Everywhere else, and on wider screens,
 * the placement is the plain random one.
 */

/** The same band the random placement uses, in percent of the viewport height. */
const MIN = 6
const MAX = 86
const GAP = 4
/** Below Tailwind's `sm`. */
const PHONE = 640

export type Zone = { top: number; bottom: number }

/** The marked elements now on screen, in viewport pixels; none on a wider screen. */
export function clearZones(): Zone[] {
  if (window.innerWidth >= PHONE) return []
  return [...document.querySelectorAll('[data-watermark-clear]')]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.height > 0 && r.bottom > 0 && r.top < window.innerHeight)
    .map((r) => ({ top: r.top, bottom: r.bottom }))
}

/** The open intervals of `y` (percent) at which a mark `height` px tall would hide one of the zones. */
function blockedBy(height: number, viewport: number, zones: Zone[]): number[][] {
  return zones
    .map((z) => [((z.top - height - GAP) / viewport) * 100, ((z.bottom + GAP) / viewport) * 100])
    .sort((a, b) => a[0] - b[0])
}

export function hides(y: number, height: number, viewport: number, zones: Zone[]): boolean {
  return blockedBy(height, viewport, zones).some(([from, to]) => y > from && y < to)
}

/**
 * Maps a plain random draw `y` (percent, uniform over the band) onto the free parts of the band, so the top stays
 * uniform over them: nothing piles up beside a zone. With no zones it is `y` itself. With no free part at all the
 * mark keeps `y`: it is never dropped or pushed off the screen.
 */
export function clearTop(y: number, height: number, viewport: number, zones: Zone[]): number {
  if (!zones.length) return y
  const free: number[][] = []
  let start = MIN
  for (const [from, to] of blockedBy(height, viewport, zones)) {
    if (from > start) free.push([start, Math.min(from, MAX)])
    start = Math.max(start, to)
  }
  if (start < MAX) free.push([start, MAX])
  const open = free.filter(([from, to]) => to > from)
  let at = ((y - MIN) / (MAX - MIN)) * open.reduce((sum, [from, to]) => sum + to - from, 0)
  for (const [from, to] of open) {
    if (at <= to - from) return from + at
    at -= to - from
  }
  return y
}
