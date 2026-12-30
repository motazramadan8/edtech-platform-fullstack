import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BAR_REST_MS, useVstreamBar } from './useVstreamBar'

/** VStream's bar is not seen from this page: what we draw beside it follows the mouse the way their bar does. */
describe('useVstreamBar', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }) })
  afterEach(() => { vi.useRealTimers() })
  const at = (x: number, y = 5) => ({ clientX: x, clientY: y })
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
  function playing(asks = true) {
    const hook = renderHook(({ on }) => useVstreamBar(on, asks), { initialProps: { on: false } })
    act(() => hook.result.current.box.onMouseEnter())
    hook.rerender({ on: true })
    return { ...hook, bar: () => hook.result.current }
  }

  it('is shown while paused, however long, and the mouse is theirs', () => {
    const { bar, rerender } = playing()
    rerender({ on: false })
    wait(60_000)
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()
  })

  it('goes when the mouse rests on the picture, and is back at its first move', () => {
    const { bar } = playing()
    expect(bar().shown).toBe(true)
    wait(BAR_REST_MS)
    expect(bar().watch?.asking).toBe(true)
    act(() => bar().watch!.onMouseEnter(at(10)))      // the layer appeared under a resting mouse
    expect(bar().shown).toBe(false)
    act(() => bar().watch!.onMouseMove(at(10)))       // some browsers repeat the place without a move
    expect(bar().shown).toBe(false)
    act(() => bar().watch!.onMouseMove(at(11)))
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()                    // the next move is theirs
  })

  it('stays while the mouse is on the bar or in its menu, which the layer never covers', () => {
    const { bar } = playing()
    wait(BAR_REST_MS + 10_000)
    expect(bar().shown).toBe(true)
    expect(bar().watch?.asking).toBe(true)
    act(() => bar().watch!.onMouseEnter(at(10)))      // later: the mouse came off the bar, so it moves
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()
  })

  it('goes at once when the mouse leaves the box, and after a while when it was never there', () => {
    const { bar } = playing()
    act(() => bar().box.onMouseLeave())
    expect(bar().shown).toBe(false)
    act(() => bar().box.onMouseEnter())
    expect(bar().shown).toBe(true)
    const away = renderHook(() => useVstreamBar(true, true))
    wait(BAR_REST_MS)
    expect(away.result.current.shown).toBe(false)
  })

  it('counts as shown again on a pause, and starts anew with the next play', () => {
    const { bar, rerender } = playing()
    act(() => bar().box.onMouseLeave())
    rerender({ on: false })
    expect(bar().shown).toBe(true)
    rerender({ on: true })
    expect(bar().shown).toBe(true)
    wait(BAR_REST_MS)
    expect(bar().shown).toBe(false)
  })

  it('without a mouse it is always shown, and no layer takes a touch', () => {
    const { bar } = playing(false)
    wait(60_000)
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()
  })
})
