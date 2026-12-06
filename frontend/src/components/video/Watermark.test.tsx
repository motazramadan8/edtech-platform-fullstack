import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MovingWatermark } from './Watermark'

/* The watermark's layering (docs/design/redesign.md §4.1): without `raised` it is exactly the current layer; with
   it (ui_v2 screens only) the lecture layer stays in its parent with a higher z-index and the exam layer moves
   into document.body. Content, density and the tamper check are the same in every case. */

const layerOf = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('div[aria-hidden][dir="ltr"]')].find((el) => el.querySelector('.grid-cols-3'))!

afterEach(() => { cleanup(); vi.useRealTimers() })

describe('MovingWatermark layering', () => {
  it('current layer (no `raised`): absolute, z-30, inside its parent, 24 tiles', () => {
    const { container } = render(<div id="player"><MovingWatermark text="Fixture · 01000000001" /></div>)
    const wm = layerOf(container)
    expect(wm.parentElement?.id).toBe('player')
    expect(wm.className).toBe('absolute inset-0 z-30 overflow-hidden pointer-events-none select-none')
    expect(wm.querySelectorAll('.grid-cols-3 > span')).toHaveLength(24)
  })

  it('current exam layer (fixed, no `raised`): fixed, z-30, where it is rendered, 36 tiles', () => {
    const { container } = render(<div id="page"><MovingWatermark fixed text="Fixture" intervalMs={4500} /></div>)
    const wm = layerOf(container)
    expect(wm.parentElement?.id).toBe('page')
    expect(wm.className).toBe('fixed inset-0 z-30 overflow-hidden pointer-events-none select-none')
    expect(wm.querySelectorAll('.grid-cols-3 > span')).toHaveLength(36)
  })

  it('ui_v2 lecture layer: still the child of the player, z-50 (above the controls at z-40), 24 tiles', () => {
    const { container } = render(<div id="player"><MovingWatermark raised text="Fixture" /></div>)
    const wm = layerOf(container)
    expect(wm.parentElement?.id).toBe('player')
    expect(wm.className).toBe('absolute inset-0 z-50 overflow-hidden pointer-events-none select-none')
    expect(wm.querySelectorAll('.grid-cols-3 > span')).toHaveLength(24)
  })

  it('ui_v2 exam layer: rendered into document.body, fixed, z-[9000], 36 tiles, same text', () => {
    const { container } = render(<div id="page" style={{ transform: 'scale(1)' }}><MovingWatermark fixed raised text="Fixture · 01000000001" intervalMs={4500} /></div>)
    expect(layerOf(container)).toBeUndefined()
    const wm = layerOf(document.body)
    expect(wm.parentElement).toBe(document.body)
    expect(wm.className).toBe('fixed inset-0 z-[9000] overflow-hidden pointer-events-none select-none')
    expect(wm.querySelectorAll('.grid-cols-3 > span')).toHaveLength(36)
    expect(wm.textContent).toContain('Fixture · 01000000001')
  })

  it('the exam layer leaves body when the exam unmounts', () => {
    const view = render(<MovingWatermark fixed raised text="Fixture" />)
    expect(layerOf(document.body)).toBeDefined()
    view.unmount()
    expect(layerOf(document.body)).toBeUndefined()
  })

  it('tamper check: silent while the moving copy is visible, fires when it is hidden (raised too)', () => {
    vi.useFakeTimers()
    const onTamper = vi.fn()
    const { container } = render(<div><MovingWatermark raised text="Fixture" onTamper={onTamper} /></div>)
    act(() => { vi.advanceTimersByTime(3000) })
    expect(onTamper).not.toHaveBeenCalled()
    const moving = layerOf(container).lastElementChild as HTMLElement
    moving.style.visibility = 'hidden'
    act(() => { vi.advanceTimersByTime(1000) })
    expect(onTamper).toHaveBeenCalled()
  })
})
