// The same cases as the student app's copy of the hook (frontend/src/components/video/useVstreamBar.test.ts): change both.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BAR_ANSWER_MS, BAR_REST_MS, BAR_SHAPES, useVstreamBar } from './useVstreamBar'

/** VStream's bar is not seen from this page: what we draw in it follows the mouse the way their bar does. */
describe('useVstreamBar', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }) })
  afterEach(() => { vi.useRealTimers() })
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
  const rest = () => wait(BAR_REST_MS + BAR_ANSWER_MS)
  type Bar = () => ReturnType<typeof useVstreamBar>
  /** in a box of 1000 x 560: their bar begins at y 488, the strip above it at 448 */
  const currentTarget = { getBoundingClientRect: () => ({ right: 1000, bottom: 560 }) } as unknown as Element
  const at = (x: number, y: number) => ({ clientX: x, clientY: y, currentTarget })
  const meet = (bar: Bar, x: number, y: number) => act(() => bar().watch!.onMouseMove(at(x, y)))
  const strip = (bar: Bar, ...moves: [x: number, y: number, dx?: number, dy?: number][]) => {
    for (const [x, y, movementX = 0, movementY = 0] of moves) act(() => bar().edge!.onMouseMove({ ...at(x, y), movementX, movementY }))
  }
  const toTheBar = (bar: Bar) => strip(bar, [300, 455], [310, 480])
  /** `from`: where the mouse came into the box; null: this page never saw it */
  function playing(asks = true, from: [number, number] | null = [10, 5]) {
    const hook = renderHook(({ on }) => useVstreamBar(on, asks), { initialProps: { on: false } })
    if (from) act(() => hook.result.current.box.onMouseEnter(at(...from)))
    hook.rerender({ on: true })
    return { ...hook, bar: () => hook.result.current }
  }

  it('is shown while paused, however long, and nothing of ours lies over the video', () => {
    const { bar, rerender } = playing()
    rerender({ on: false })
    wait(60_000)
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()
    expect(bar().edge).toBeNull()
  })

  it('goes when the mouse rests, and is back at its first move over the picture', () => {
    const { bar } = playing()
    wait(BAR_REST_MS)
    expect(bar().watch!.style).toEqual({ clipPath: BAR_SHAPES.watch })      // it asks over the picture only
    act(() => bar().watch!.onMouseOver(at(10, 5)))    // the layer appeared: where this page last saw the mouse
    meet(bar, 10, 5)                                  // some browsers repeat the place without a move
    expect(bar().shown).toBe(true)
    wait(BAR_ANSWER_MS)
    expect(bar().shown).toBe(false)
    expect(bar().watch!.style).toEqual({ clipPath: BAR_SHAPES.watch })      // hidden or not: never over the bar
    meet(bar, 11, 5)
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()                    // the next move is theirs
  })

  it('never goes while the mouse moves over the picture', () => {
    const { bar } = playing()
    for (let i = 0; i < 5; i++) {
      wait(BAR_REST_MS + 50)
      act(() => bar().watch!.onMouseOver(at(i, 5)))
      meet(bar, i + 100, 5)
      expect(bar().shown).toBe(true)
      expect(bar().watch).toBeNull()
    }
  })

  it('stays while the mouse is on the bar or in its menu, and no layer ever lies there', () => {
    const { bar } = playing()
    expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip })
    toTheBar(bar)
    wait(60_000)
    expect(bar().shown).toBe(true)
    expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip })
    expect(bar().watch!.style).toEqual({ clipPath: BAR_SHAPES.watch })
  })

  it('never covers the bar or its menu when it knows nothing: the play came from their own button', () => {
    const { bar } = playing(true, null)               // no event of ours, ever
    for (let t = 0; t < 10_000; t += 100) {
      wait(100)
      if (bar().watch) expect(bar().watch!.style).toEqual({ clipPath: BAR_SHAPES.watch })
      expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip })
    }
    expect(bar().watch).not.toBeNull()
  })

  it.each([['from below onto the bar', 300, 559], ['from the right onto the menu', 999, 300]])('a mouse that comes %s stays there: the bar stays', (_, x, y) => {
    const { bar } = playing(true, null)
    act(() => bar().box.onMouseEnter(at(x, y)))
    wait(60_000)
    expect(bar().shown).toBe(true)
  })

  it.each([
    ['up from the bar', [[300, 480], [300, 455]]],
    ['out of the menu to its side', [[635, 400], [608, 400]]],
    ['out of the menu upwards', [[800, 215], [800, 188]]],
    ['with one event on the strip', [[300, 470, 0, -60]]],
  ] as [string, [number, number, number?, number?][]][])('goes once the mouse left the bar and rests: %s', (_, moves) => {
    const { bar } = playing()
    toTheBar(bar)
    wait(1000)
    strip(bar, ...moves)
    expect(bar().shown).toBe(true)
    rest()
    expect(bar().shown).toBe(false)
  })

  it('leaves the corner of the menu alone however long the mouse was out of it', () => {
    const { bar } = playing()
    toTheBar(bar)
    wait(1000)
    strip(bar, [635, 400], [608, 400])                // out to the picture
    wait(60_000)
    meet(bar, 500, 400)                               // the first move
    strip(bar, [605, 400], [632, 400])                // and in again
    wait(60_000)
    expect(bar().shown).toBe(true)
    expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip })
    expect(bar().watch!.style).toEqual({ clipPath: BAR_SHAPES.watch })
  })

  it('a mouse that only touches the strip around the menu is still in the menu', () => {
    const { bar } = playing()
    toTheBar(bar)
    wait(1000)
    strip(bar, [638, 400], [634, 400], [637, 400])
    wait(60_000)
    expect(bar().shown).toBe(true)
  })

  it.each([
    ['slowing down on the strip', [[300, 452, 0, 14], [300, 462], [300, 467], [300, 468]]],
    ['coming to rest on the strip', [[300, 452, 0, 8], [300, 458, 0, 6], [300, 461, 0, 3], [300, 462, 0, 1]]],
    ['one event without a known step', [[300, 470, 0, 0]]],
    ['turning back on it', [[300, 455], [300, 475], [300, 460]]],
  ] as [string, [number, number, number?, number?][]][])('goes when the mouse rests short of the bar: %s', (_, moves) => {
    const { bar } = playing()
    strip(bar, ...moves)
    rest()
    expect(bar().shown).toBe(false)
  })

  it('one event of a fast move, after an old crossing the other way, counts by its own step', () => {
    const { bar } = playing()
    strip(bar, [300, 480], [290, 460])
    wait(1000)
    strip(bar, [300, 465, 2, 60])
    wait(60_000)
    expect(bar().shown).toBe(true)
  })

  it('a mouse met over the picture is not on the bar, even when it jumped over the strip', () => {
    const { bar } = playing()
    toTheBar(bar)
    wait(BAR_REST_MS)
    meet(bar, 10, 5)
    rest()
    expect(bar().shown).toBe(false)
  })

  it('goes at once when the mouse leaves the box, whatever was on its way, and after a while when it was never there', () => {
    const { bar } = playing()
    toTheBar(bar)
    act(() => bar().box.onMouseLeave())
    expect(bar().shown).toBe(false)
    wait(BAR_REST_MS)
    expect(bar().shown).toBe(false)
    act(() => bar().box.onMouseEnter(at(10, 5)))
    expect(bar().shown).toBe(true)
    const away = renderHook(() => useVstreamBar(true, true))
    rest()
    expect(away.result.current.shown).toBe(false)
  })

  it('starts anew with every play: the mouse may have left the bar while it was paused', () => {
    const { bar, rerender } = playing()
    toTheBar(bar)
    rerender({ on: false })
    expect(bar().shown).toBe(true)
    rerender({ on: true })
    expect(bar().shown).toBe(true)
    rest()
    expect(bar().shown).toBe(false)
  })

  it('our own button is part of the bar, and does not look hovered for good', () => {
    const { bar } = playing()
    act(() => bar().button.onMouseMove())
    expect(bar().hovered).toBe(true)
    wait(1200)                                        // a mouse that went on into their frame is never reported as gone
    expect(bar().hovered).toBe(false)
    wait(60_000)
    expect(bar().shown).toBe(true)
    act(() => bar().button.onMouseMove())
    act(() => bar().button.onMouseLeave())
    expect(bar().hovered).toBe(false)
  })

  it('a mouse on our spot over their button brings the bar back and keeps it', () => {
    const { bar } = playing()
    wait(2200)
    expect(bar().shown).toBe(false)
    act(() => bar().cover.onMouseMove())
    expect(bar().shown).toBe(true)
    wait(60_000)
    expect(bar().shown).toBe(true)
  })

  it('without a mouse it is always shown, and nothing takes a touch', () => {
    const { bar } = playing(false)
    act(() => bar().button.onMouseMove())             // a tap is reported as a mouse move too
    expect(bar().hovered).toBe(false)
    wait(60_000)
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()
    expect(bar().edge).toBeNull()
  })
})
