import { useEffect, useRef, type RefObject } from 'react'
import { getTracker } from '@/lib/tracker'
import type { EngineState } from './engines'

const LECTURE_PATH = /\/courses\/(\d+)\/lectures\/(\d+)/
const COMPLETE_AT = 0.95 // fraction of the video that counts as "completed"
const SEEK_JUMP = 3      // seconds jumped between two state updates that counts as a seek

/**
 * Reports playback to the behaviour tracker for EVERY player engine (uploaded/HLS, YouTube, Vimeo)
 * by watching the player's shared EngineState — so it works whatever is inside the player.
 *
 * Events (metadata.duration = seconds actually watched, which the watch-time reports sum):
 *   video_play · video_pause · video_seek · video_complete (once, at 95%)
 * The tracker is looked up at event time, so a player that mounts before the tracker starts
 * is still tracked. `resumingRef`: the position the player itself is going back to (watchProgress.ts); that jump is not
 * a seek of the student.
 */
export function useVideoTracking(state: EngineState, resumingRef?: RefObject<number | null>) {
  const ids = useRef(lectureIds())
  const watchStart = useRef<number | null>(null)
  const lastPos = useRef(0)
  const completed = useRef(false)
  const prevPlaying = useRef(false)
  const latest = useRef(state)
  useEffect(() => { latest.current = state }, [state])

  const base = () => ({
    ...ids.current,
    position: Math.round(latest.current.current),
    video_duration: Math.round(latest.current.duration) || undefined,
  })
  const watched = () => {
    if (watchStart.current === null) return 0
    const s = Math.round((Date.now() - watchStart.current) / 1000)
    watchStart.current = null
    return Math.max(0, Math.min(s, 6 * 3600))
  }
  const push = (type: string, meta: Record<string, unknown>) => getTracker()?.push(type, meta)

  // play / pause transitions
  useEffect(() => {
    if (state.playing === prevPlaying.current) return
    prevPlaying.current = state.playing
    if (state.playing) {
      watchStart.current = Date.now()
      push('video_play', base())
    } else {
      push('video_pause', { ...base(), duration: watched() })
    }
     
  }, [state.playing])

  // seeks + completion (position updates)
  useEffect(() => {
    const pos = state.current
    const back = resumingRef?.current != null && Math.abs(pos - resumingRef.current) <= SEEK_JUMP
    if (back) resumingRef.current = null
    if (!back && Math.abs(pos - lastPos.current) > SEEK_JUMP + 1) {
      push('video_seek', { ...base(), from: Math.round(lastPos.current), to: Math.round(pos) })
    }
    lastPos.current = pos
    if (!completed.current && state.duration > 0 && pos >= state.duration * COMPLETE_AT) {
      completed.current = true
      const segment = state.playing ? watched() : 0
      if (state.playing) watchStart.current = Date.now() // keep counting the rest of the session
      push('video_complete', { ...base(), duration: segment, totalDuration: Math.round(state.duration) })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.current, state.duration])

  // leaving the lecture while playing: close the open watch segment
  useEffect(() => {
    const close = () => {
      if (watchStart.current !== null) push('video_pause', { ...base(), duration: watched(), reason: 'leave' })
    }
    window.addEventListener('pagehide', close)
    return () => { window.removeEventListener('pagehide', close); close() }
     
  }, [])
}

function lectureIds(): { course_id?: number; lecture_id?: number } {
  const m = LECTURE_PATH.exec(window.location.pathname)
  return m ? { course_id: Number(m[1]), lecture_id: Number(m[2]) } : {}
}
