import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clearTop, clearZones } from './watermarkPlacement'

/**
 * Moving, semi-transparent identity watermark (student name · phone · date — lib/watermark.ts).
 *
 * It wanders across the area so it can't be cropped out of a screen recording, and a faint
 * tiled copy covers the whole surface so even a partial screenshot shows who took it.
 * If it is removed or hidden (e.g. through dev tools) `onTamper` fires — the player pauses.
 *
 * On a phone the exam's moving copy rests off whatever the page marks `data-watermark-clear` (the exam's title and
 * timer; watermarkPlacement.ts). Placement only: the tiled copy still covers those too.
 *
 * `raised` is the redesign's layering (docs/design/redesign.md §4.1), used only by the ui_v2 screens; without it
 * the layer is exactly what it always was. Content, density, interval, look and tamper check never change:
 * - lecture (not `fixed`): the same absolute child of the player wrapper, its z-index raised above the player's
 *   controls bar and error overlay (z-40), so every player layer sits under it;
 * - exam (`fixed`): rendered through a portal into document.body, so no ancestor transform / filter / contain /
 *   overflow can clip it or make its `fixed` box-relative, at a z-index above every page layer (exam dialogs are
 *   z-50) and below only the protection overlays (z-[9998] / z-[9999]).
 */
export function MovingWatermark({
  text,
  fixed = false,
  intervalMs = 3500,
  onTamper,
  raised = false,
}: {
  text: string
  /** cover the viewport (exams) instead of the parent element (video player) */
  fixed?: boolean
  intervalMs?: number
  onTamper?: () => void
  /** the ui_v2 layering (§4.1); see above */
  raised?: boolean
}) {
  const [pos, setPos] = useState({ x: 12, y: 14, glide: true })
  const markRef = useRef<HTMLDivElement>(null)
  const tamperRef = useRef(onTamper)
  useEffect(() => { tamperRef.current = onTamper }, [onTamper])

  useEffect(() => {
    const id = window.setInterval(() => {
      const x = 4 + Math.random() * 72
      const y = 6 + Math.random() * 80
      setPos({ x, y: fixed ? clearTop(y, markRef.current?.offsetHeight ?? 0, window.innerHeight, clearZones()) : y, glide: true })
    }, intervalMs)
    return () => window.clearInterval(id)
  }, [fixed, intervalMs])

  // Exams on a phone: the page can bring the title or the timer under a resting mark (first draw, a scroll, the
  // start of the exam). The mark then steps off them at once; nothing else about it changes.
  useLayoutEffect(() => {
    if (!fixed) return
    const step = () => {
      const el = markRef.current
      if (!el) return
      const box = el.getBoundingClientRect()
      const zones = clearZones()
      if (!zones.some((z) => box.top < z.bottom && box.bottom > z.top)) return
      setPos((p) => {
        const y = clearTop(p.y, el.offsetHeight, window.innerHeight, zones)
        return y === p.y ? p : { x: p.x, y, glide: false }
      })
    }
    step()
    const id = window.setInterval(step, 500)
    window.addEventListener('resize', step)
    return () => { window.clearInterval(id); window.removeEventListener('resize', step) }
  }, [fixed, text]) // `text` arrives after the first draw: the mark is placed as soon as it exists

  useEffect(() => {
    const id = window.setInterval(() => {
      const el = markRef.current
      if (!el || !el.isConnected) return tamperRef.current?.()
      const style = window.getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.15) {
        tamperRef.current?.()
      }
    }, 1000)
    return () => window.clearInterval(id)
  }, [])

  if (!text) return null
  const tiles = Array.from({ length: fixed ? 36 : 24 })

  const layer = (
    <div
      aria-hidden
      dir="ltr"
      className={raised
        ? `${fixed ? 'fixed' : 'absolute'} inset-0 ${fixed ? RAISED_EXAM_Z : RAISED_LECTURE_Z} overflow-hidden pointer-events-none select-none`
        : `${fixed ? 'fixed' : 'absolute'} inset-0 z-30 overflow-hidden pointer-events-none select-none`}
      onCopy={(e) => e.preventDefault()}
    >
      {/* faint tiled copy: survives crops of any part of the frame */}
      <div className="absolute -inset-1/4 grid grid-cols-3 content-around -rotate-[18deg] opacity-[0.16]">
        {tiles.map((_, i) => (
          <span key={i} className="text-center text-xs md:text-sm font-bold text-white whitespace-nowrap py-5"
            style={{ textShadow: '0 0 2px rgba(0,0,0,0.9)' }}>
            {text}
          </span>
        ))}
      </div>
      {/* moving copy */}
      <div
        ref={markRef}
        className="absolute rounded-md px-2 py-1 text-sm md:text-base font-bold tracking-wider text-white/60 whitespace-nowrap"
        style={{
          left: `${pos.x}%`,
          top: `${pos.y}%`,
          opacity: 0.75,
          transition: pos.glide ? `left ${intervalMs * 0.6}ms ease-in-out, top ${intervalMs * 0.6}ms ease-in-out` : 'none',
          textShadow: '0 0 3px rgba(0,0,0,0.85), 0 0 1px rgba(0,0,0,0.9)',
          background: 'rgba(0,0,0,0.12)',
        }}
      >
        {text}
      </div>
    </div>
  )
  return raised && fixed ? createPortal(layer, document.body) : layer
}

/** ui_v2 lecture layer: above the player's controls bar and error overlay (z-40). */
const RAISED_LECTURE_Z = 'z-50'
/** ui_v2 exam layer: above every page layer (dialogs are z-50), under the protection overlays (z-[9998]+). */
const RAISED_EXAM_Z = 'z-[9000]'
