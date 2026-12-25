import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_STATE, type Engine, type EngineState } from './engines'
import { BEAT_MS, WatchProgressContext, resumeTarget, useWatchProgress } from './watchProgress'

const push = vi.hoisted(() => vi.fn())
vi.mock('@/lib/tracker', () => ({ getTracker: () => ({ push }) }))
const { useVideoTracking } = await import('./useVideoTracking')

const beat = vi.fn()
const seek = vi.fn()
const engine = () => ({ seek }) as unknown as Engine
type Guard = (from: number, to: number) => number

function player(startAt: number | null, guard?: Guard) {
  const sink = startAt === null ? null : { startAt, beat }
  const wrapper = ({ children }: { children: ReactNode }) => <WatchProgressContext.Provider value={sink}>{children}</WatchProgressContext.Provider>
  let state: EngineState = { ...INITIAL_STATE, ready: true, duration: 600 }
  const h = renderHook(({ s, g }: { s: EngineState; g?: Guard }) => { useVideoTracking(s, useWatchProgress(s, engine, g)) },
    { wrapper, initialProps: { s: state, g: guard } })
  const set = (patch: Partial<EngineState>, g = guard) => { state = { ...state, ...patch }; h.rerender({ s: state, g }) }
  return { set, unmount: h.unmount }
}
const tick = (ms = BEAT_MS) => act(() => { vi.advanceTimersByTime(ms) })
const seeks = () => push.mock.calls.filter(([type]) => type === 'video_seek')

beforeEach(() => { vi.useFakeTimers(); beat.mockClear(); seek.mockClear(); push.mockClear() })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('watch beats', () => {
  it('sends the start, every 15 s of playing, and the place where it stopped; nothing while paused', () => {
    const p = player(0)
    tick(); expect(beat).not.toHaveBeenCalled()
    p.set({ playing: true }); p.set({ current: 15 }); tick(); p.set({ current: 20 }); p.set({ playing: false })
    expect(beat.mock.calls).toEqual([[0, false], [15, false], [20, true]])
    tick(5 * BEAT_MS)
    p.unmount()
    expect(beat).toHaveBeenCalledTimes(3)
  })
  it('sends the last place when the student leaves while it plays, once', () => {
    const p = player(0)
    p.set({ playing: true }); p.set({ current: 7 })
    window.dispatchEvent(new Event('pagehide')); p.unmount()
    expect(beat.mock.calls).toEqual([[0, false], [7, true]])
  })
  it('does nothing at all without a provider (the current screens, staff)', () => {
    const p = player(null)
    p.set({ playing: true }); p.set({ current: 40 }); tick(); p.unmount()
    expect(beat).not.toHaveBeenCalled(); expect(seek).not.toHaveBeenCalled()
  })
})

describe('resume', () => {
  it('goes back on the first play only, is not reported as a seek, and never sends the start of the video', () => {
    const p = player(120)
    expect(seek).not.toHaveBeenCalled()
    p.set({ playing: true }); expect(seek).toHaveBeenCalledExactlyOnceWith(120)
    p.set({ current: 0.2 }); tick()
    expect(beat).not.toHaveBeenCalled()
    p.set({ current: 120.1 }); p.set({ current: 135 }); tick()
    expect(beat.mock.calls).toEqual([[135, false]])
    expect(seeks()).toHaveLength(1) // 120.1 → 135 is a jump in this test, the resume is not
    p.set({ playing: false }); p.set({ current: 0 }); p.set({ playing: true })
    expect(seek).toHaveBeenCalledTimes(1)
  })
  it('waits for a duration that comes late', () => {
    const p = player(120)
    p.set({ playing: true, duration: 0 }); tick()
    expect(beat).not.toHaveBeenCalled()
    p.set({ duration: 600 }); expect(seek).toHaveBeenCalledWith(120)
  })
  it('a student who drags elsewhere during the jump is still counted', () => {
    const p = player(120)
    p.set({ playing: true }); p.set({ current: 300 }); tick()
    expect(beat.mock.calls).toEqual([[300, false]])
  })
  it('leaves a place the student chose before playing', () => {
    const p = player(120)
    p.set({ current: 50 }); p.set({ playing: true })
    expect(seek).not.toHaveBeenCalled()
  })
  it('never passes an unanswered question, and waits while the questions load', () => {
    const p = player(120, (from, to) => Math.min(from, to))
    p.set({ playing: true }); expect(seek).not.toHaveBeenCalled()
    p.set({ current: 1 }, (_from, to) => Math.min(to, 60))
    expect(seek).toHaveBeenCalledExactlyOnceWith(60)
  })
  it.each([[5, 600, null], [590, 600, null], [120, 0, null], [120, 600, 120]])('%s of %s → %s', (at, duration, to) => {
    expect(resumeTarget(at, duration)).toBe(to)
  })
})
