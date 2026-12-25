/**
 * Watch progress of the lecture on screen (backend/courses/progress.py): the student's position is sent every
 * BEAT_MS while the video plays, when it stops and when the student leaves; with the parts of the video that were played (each second counts
 * once, a skipped part does not). The next
 * visit starts where they stopped.
 *
 * Only the redesigned lecture page provides it (WatchProgressProvider), and only for a student: without a provider the
 * player sends nothing and always starts at 0, exactly as before.
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Engine, EngineState } from './engines'

export type Part = [number, number]

export interface WatchProgressSink {
  /** where the student stopped last time, in seconds */
  startAt: number
  /** `parts`: what was played since the last beat, [from, to] in seconds of the video. `last`: playback stopped or the
   *  page is being left. Resolves false when the server did not take it. */
  beat(position: number, parts: Part[], last: boolean): Promise<boolean>
}

export const WatchProgressContext = createContext<WatchProgressSink | null>(null)

export const BEAT_MS = 15_000
/** Two position updates this far apart (in seconds of video), or further than the time between them allows: a seek. */
const STEP = 4
/** The server takes at most 100 parts in one beat. */
const MAX_PARTS = 100
/** Stopped in the first seconds, or in the last ones: the next visit starts from the beginning. */
export const RESUME_MIN = 10
export const RESUME_TAIL = 15

const round1 = (x: number) => Math.round(x * 10) / 10

/** Where to go on, or null to start from the beginning. */
export function resumeTarget(startAt: number, duration: number): number | null {
  return startAt >= RESUME_MIN && duration > 0 && startAt < duration - RESUME_TAIL ? startAt : null
}

/**
 * `guard`: where a seek may land (in-video questions). Returns the position the player itself goes back to, until the
 * behaviour tracker has seen that jump (it is not a seek of the student: useVideoTracking).
 */
export function useWatchProgress(state: EngineState, engine: () => Engine | null, guard?: (from: number, to: number) => number) {
  const context = useContext(WatchProgressContext)
  const [sink] = useState(context) // one lecture per mount: the last beat still belongs to it after the page moved on
  const latest = useRef(state)
  useEffect(() => { latest.current = state }, [state])
  const sent = useRef<number | null>(sink && sink.startAt > 0 ? sink.startAt : null)
  const started = useRef(false)
  const played = useRef<Part[]>([])
  const step = useRef<{ at: number; time: number } | null>(null) // the last update while playing
  // the old position is not settled yet: nothing is sent, so the start of the video never overwrites it
  const pending = useRef(!!sink && sink.startAt >= RESUME_MIN)
  const jump = useRef<{ from: number; to: number } | null>(null)
  const goingBackTo = useRef<number | null>(null)

  const send = (last: boolean) => {
    if (!sink || !started.current || pending.current || jump.current) return
    const at = Math.round(latest.current.current)
    const parts = played.current.filter(([a, b]) => b - a >= 0.1).map(([a, b]): Part => [round1(a), round1(b)])
    if (at === sent.current && parts.length === 0) return
    sent.current = at
    played.current = []
    // a beat the server did not get: its parts go with the next one
    void sink.beat(at, parts, last).then((ok) => { if (!ok) played.current = [...parts, ...played.current].slice(-MAX_PARTS) })
  }

  // The resume waits for the first play: a seek on a YouTube video that was not played yet would start it.
  const { playing, duration, current } = state
  useEffect(() => {
    if (!sink || !pending.current || !playing) return
    if (current >= RESUME_MIN) { pending.current = false; return } // the student chose a place, or it could not be done
    if (!(duration > 0)) return
    const target = resumeTarget(sink.startAt, duration)
    if (target === null) { pending.current = false; return }
    const to = guard ? guard(current, target) : target
    if (to <= current) return // the questions are still loading: tried again with the next update
    pending.current = false
    jump.current = { from: current, to }
    goingBackTo.current = to
    engine()?.seek(to)
  }, [sink, playing, duration, current, guard, engine])
  // landed (or the student went somewhere else meanwhile)
  useEffect(() => {
    const j = jump.current
    if (j && (Math.abs(current - j.to) < 3 || Math.abs(current - j.from) > 4)) jump.current = null
  }, [current])

  // the parts played: consecutive position updates while it plays; a jump starts a new part
  const rate = state.rate
  useEffect(() => {
    if (!sink || !playing) { step.current = null; return }
    const before = step.current
    const time = Date.now()
    step.current = { at: current, time }
    if (!before) return
    const moved = current - before.at
    if (moved <= 0 || moved > Math.max(STEP, ((time - before.time) / 1000) * rate + 2)) return
    const open = played.current.at(-1)
    if (open && Math.abs(open[1] - before.at) < 0.05) open[1] = current
    else played.current = [...played.current, [before.at, current] as Part].slice(-MAX_PARTS)
  }, [sink, playing, current, rate])

  useEffect(() => {
    if (!sink || !playing) return
    started.current = true
    send(false) // the first beat of a new lecture is the server's starting point
    const timer = setInterval(() => send(false), BEAT_MS)
    return () => { clearInterval(timer); send(true) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing])
  useEffect(() => {
    if (!sink) return
    const leave = () => send(true)
    window.addEventListener('pagehide', leave)
    return () => window.removeEventListener('pagehide', leave)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return goingBackTo
}
