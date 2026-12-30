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
  function playing(asks = true) {
    const hook = renderHook(({ on }) => useVstreamBar(on, asks), { initialProps: { on: false } })
    act(() => hook.result.current.box.onMouseEnter())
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

  it('goes when the mouse rests, and is back at its first move, wherever that is', () => {
    const { bar } = playing()
    wait(BAR_REST_MS)
    expect(bar().watch!.style).toEqual({ clipPath: BAR_SHAPES.watch.bar })      // it asks over the picture only: the menu may be open
    act(() => bar().watch!.onMouseOver(at(10, 5)))    // the layer appeared: where this page last saw the mouse
    meet(bar, 10, 5)                                  // some browsers repeat the place without a move
    expect(bar().shown).toBe(true)
    wait(BAR_ANSWER_MS)
    expect(bar().shown).toBe(false)
    expect(bar().watch!.style).toBeUndefined()        // over everything
    meet(bar, 11, 5)
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()                    // the next move is theirs
    wait(BAR_REST_MS)
    expect(bar().watch!.style).toEqual({ clipPath: BAR_SHAPES.watch.picture })  // the bar has gone since, and its menu with it
    wait(BAR_ANSWER_MS)
    meet(bar, 900, 520)                               // the first move is on the bar
    wait(60_000)
    expect(bar().shown).toBe(true)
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

  it('stays while the mouse is on the bar or in its menu, whose corner is then free', () => {
    const { bar } = playing()
    rest()
    meet(bar, 10, 5)
    expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip.picture })
    toTheBar(bar)
    wait(150)                                         // the strip never changes under a moving mouse
    expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip.bar })
    wait(60_000)
    expect(bar().shown).toBe(true)
    expect(bar().watch!.style).toEqual({ clipPath: BAR_SHAPES.watch.bar })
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

  it('leaves the menu alone when the mouse goes out of it and comes back: it may still be open', () => {
    const { bar } = playing()
    toTheBar(bar)
    wait(1000)
    strip(bar, [635, 400], [608, 400])                // out to the picture, for less than the bar lives
    wait(1500)
    expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip.bar })
    strip(bar, [605, 400], [632, 400])                // and in again
    wait(60_000)
    expect(bar().shown).toBe(true)
    expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip.bar })
    strip(bar, [635, 400], [608, 400])
    rest()                                            // it rests on the picture: the bar goes, and the menu with it
    expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip.picture })
  })

  it('a play may begin with the menu open', () => {
    const { bar } = playing()
    expect(bar().edge!.style).toEqual({ clipPath: BAR_SHAPES.strip.bar })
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
    act(() => bar().box.onMouseEnter())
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
