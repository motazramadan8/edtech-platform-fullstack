import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * Moving, semi-transparent identity watermark (student name · phone · date — lib/watermark.ts).
 *
 * It wanders across the area so it can't be cropped out of a screen recording, and a faint
 * tiled copy covers the whole surface so even a partial screenshot shows who took it.
 * If it is removed or hidden (e.g. through dev tools) `onTamper` fires — the player pauses.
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
  const [pos, setPos] = useState({ x: 12, y: 14 })
  const markRef = useRef<HTMLDivElement>(null)
  const tamperRef = useRef(onTamper)
  useEffect(() => { tamperRef.current = onTamper }, [onTamper])

  useEffect(() => {
    const id = window.setInterval(() => {
      setPos({ x: 4 + Math.random() * 72, y: 6 + Math.random() * 80 })
    }, intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])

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
          transition: `left ${intervalMs * 0.6}ms ease-in-out, top ${intervalMs * 0.6}ms ease-in-out`,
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
