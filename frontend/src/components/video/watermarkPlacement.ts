/**
 * Where the exam watermark's moving copy may rest on a phone: off the elements marked `data-watermark-clear`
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

/**
 * The top (percent) for a mark `height` px tall that wants `y`: `y` itself when it hides nothing, else the same
 * random draw spread over the free parts of the band, so the mark stays as unpredictable as before. With no free
 * part at all the mark keeps `y`: it is never dropped or pushed off the screen.
 */
export function clearTop(y: number, height: number, viewport: number, zones: Zone[]): number {
  const blocked = zones
    .map((z) => [((z.top - height - GAP) / viewport) * 100, ((z.bottom + GAP) / viewport) * 100])
    .sort((a, b) => a[0] - b[0])
  if (!blocked.some(([from, to]) => y > from && y < to)) return y
  const free: number[][] = []
  let start = MIN
  for (const [from, to] of blocked) {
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
