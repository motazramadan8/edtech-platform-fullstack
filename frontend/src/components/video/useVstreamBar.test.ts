import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BAR_ANSWER_MS, BAR_REST_MS, useVstreamBar } from './useVstreamBar'

/** VStream's bar is not seen from this page: what we draw beside it follows the mouse the way their bar does. */
describe('useVstreamBar', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }) })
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

  it('goes when the mouse rests, and is back at its first move', () => {
    const { bar } = playing()
    wait(BAR_REST_MS)
    expect(bar().watch).not.toBeNull()
    act(() => bar().watch!.onMouseOver(at(10)))       // the layer appeared: where this page last saw the mouse
    act(() => bar().watch!.onMouseMove(at(10)))       // some browsers repeat the place without a move
    expect(bar().shown).toBe(true)
    wait(BAR_ANSWER_MS)
    expect(bar().shown).toBe(false)
    act(() => bar().watch!.onMouseMove(at(11)))
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()                    // the next move is theirs
  })

  it('never goes while the mouse moves over the picture', () => {
    const { bar } = playing()
    for (let i = 0; i < 5; i++) {
      wait(BAR_REST_MS + 50)
      act(() => { bar().watch!.onMouseOver(at(i)); bar().watch!.onMouseMove(at(i + 100)) })
      expect(bar().shown).toBe(true)
      expect(bar().watch).toBeNull()
    }
  })

  /** the mouse crosses the strip around the bar of a box of 1000 x 560, from one place to the other */
  const cross = (edge: NonNullable<ReturnType<typeof useVstreamBar>['edge']>, from: [number, number], to: [number, number]) => act(() => {
    const currentTarget = { getBoundingClientRect: () => ({ right: 1000, bottom: 560 }) } as unknown as Element
    for (const place of [from, to]) edge.onMouseMove({ ...at(...place), currentTarget })
  })

  it.each([
    ['down to the bar', [300, 460], [310, 490]],
    ['from the side to the menu', [605, 400], [635, 395]],
    ['from above to the menu', [800, 185], [790, 215]],
  ] as [string, [number, number], [number, number]][])('stays while the mouse is on the bar or in its menu, and goes once it is back: %s', (_, out, into) => {
    const { bar } = playing()
    cross(bar().edge!, out, into)
    wait(60_000)
    expect(bar().shown).toBe(true)
    cross(bar().edge!, into, out)                     // back over the picture, where it rests
    expect(bar().shown).toBe(true)
    wait(BAR_REST_MS + BAR_ANSWER_MS)
    expect(bar().shown).toBe(false)
    cross(bar().edge!, out, into)
    expect(bar().shown).toBe(true)
    act(() => bar().box.onMouseLeave())
    expect(bar().shown).toBe(false)
  })

  it('a new crossing is not measured against the last one: nothing says that the mouse left the strip', () => {
    const { bar } = playing()
    cross(bar().edge!, [300, 490], [290, 470])        // back to the picture
    wait(1000)
    cross(bar().edge!, [300, 465], [300, 465])        // one event of a fast move down to the bar
    wait(60_000)
    expect(bar().shown).toBe(true)
  })

  it('a mouse that turns round on the strip counts by its last step', () => {
    const { bar } = playing()
    cross(bar().edge!, [300, 490], [300, 465])        // up
    cross(bar().edge!, [300, 470], [300, 485])        // and down again at once
    wait(60_000)
    expect(bar().shown).toBe(true)
  })

  it('our own button is part of the bar', () => {
    const { bar } = playing()
    act(() => bar().button.onMouseMove())
    wait(60_000)
    expect(bar().shown).toBe(true)
  })

  it('a mouse met over the picture is not on the bar, even when it jumped over the strip', () => {
    const { bar } = playing()
    cross(bar().edge!, [300, 460], [300, 490])
    wait(BAR_REST_MS)
    act(() => bar().watch!.onMouseMove(at(10)))
    wait(BAR_REST_MS + BAR_ANSWER_MS)
    expect(bar().shown).toBe(false)
  })

  it('goes at once when the mouse leaves the box, and after a while when it was never there', () => {
    const { bar } = playing()
    act(() => bar().box.onMouseLeave())
    expect(bar().shown).toBe(false)
    wait(BAR_REST_MS)                                 // the question that was on its way does not bring it back
    expect(bar().shown).toBe(false)
    act(() => bar().box.onMouseEnter())
    expect(bar().shown).toBe(true)
    const away = renderHook(() => useVstreamBar(true, true))
    wait(BAR_REST_MS + BAR_ANSWER_MS)
    expect(away.result.current.shown).toBe(false)
  })

  it('counts as shown again on a pause, and starts anew with the next play', () => {
    const { bar, rerender } = playing()
    act(() => bar().box.onMouseLeave())
    rerender({ on: false })
    expect(bar().shown).toBe(true)
    rerender({ on: true })
    expect(bar().shown).toBe(true)
    wait(BAR_REST_MS + BAR_ANSWER_MS)
    expect(bar().shown).toBe(false)
  })

  it('without a mouse it is always shown, and no layer takes a touch', () => {
    const { bar } = playing(false)
    wait(60_000)
    expect(bar().shown).toBe(true)
    expect(bar().watch).toBeNull()
    expect(bar().edge).toBeNull()
  })
})
