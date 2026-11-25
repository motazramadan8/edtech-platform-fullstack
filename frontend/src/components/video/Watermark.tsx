import { useEffect, useRef, useState } from 'react'

/**
 * Moving, semi-transparent identity watermark (student name · phone · date — lib/watermark.ts).
 *
 * It wanders across the area so it can't be cropped out of a screen recording, and a faint
 * tiled copy covers the whole surface so even a partial screenshot shows who took it.
 * If it is removed or hidden (e.g. through dev tools) `onTamper` fires — the player pauses.
 */
export function MovingWatermark({
  text,
  fixed = false,
  intervalMs = 3500,
  onTamper,
}: {
  text: string
  /** cover the viewport (exams) instead of the parent element (video player) */
  fixed?: boolean
  intervalMs?: number
  onTamper?: () => void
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

  return (
    <div
      aria-hidden
      dir="ltr"
      className={`${fixed ? 'fixed' : 'absolute'} inset-0 z-30 overflow-hidden pointer-events-none select-none`}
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
}
