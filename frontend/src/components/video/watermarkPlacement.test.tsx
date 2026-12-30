import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MovingWatermark } from './Watermark'
import { clearTop } from './watermarkPlacement'

// a 1000px tall phone, a title from 100px to 200px, a 30px mark
const zones = [{ top: 100, bottom: 200 }]
const hides = (y: number) => y * 10 < 200 && y * 10 + 30 > 100

// the band's draws as a fixed grid: evenly spaced, no randomness
const GRID = Array.from({ length: 1000 }, (_, i) => 6 + ((i + 0.5) / 1000) * 80)

describe('clearTop', () => {
  it('changes nothing with no zones', () => {
    for (const y of [6, 14, 40, 86]) expect(clearTop(y, 30, 1000, [])).toBe(y)
  })

  it('spreads the draws uniformly over the free space, with no pile beside the title', () => {
    // free for a 30px mark: tops 6-6.6% and 20.4-86%
    const free = [[6, 6.6], [20.4, 86]]
    const total = free.reduce((sum, [a, b]) => sum + b - a, 0)
    const out = GRID.map((y) => clearTop(y, 30, 1000, zones))
    for (const y of out) {
      expect(hides(y)).toBe(false)
      expect(y).toBeGreaterThanOrEqual(6)
      expect(y).toBeLessThanOrEqual(86)
    }
    for (const [from, to] of [[6, 6.6], [20.4, 30.4], [30.4, 40.4], [50, 60], [76, 86]]) {
      const share = out.filter((y) => y >= from && y <= to).length / out.length
      expect(Math.abs(share - (to - from) / total)).toBeLessThan(0.002)
    }
  })

  it('keeps the draw when the whole band is taken: the mark is never pushed off screen', () => {
    expect(clearTop(40, 30, 1000, [{ top: 0, bottom: 1000 }])).toBe(40)
  })
})

describe('the redesigned exam mark on a phone', () => {
  const width = window.innerWidth
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.useRealTimers()
    window.innerWidth = width
    document.body.innerHTML = ''
  })

  // jsdom lays nothing out: the title and the mark get their boxes from here
  function layout(innerWidth: number) {
    window.innerWidth = innerWidth
    const title = document.createElement('h1')
    title.setAttribute('data-watermark-clear', '')
    document.body.appendChild(title)
    const height = window.innerHeight
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(30)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = this === title ? height * 0.1 : (parseFloat((this as HTMLElement).style.top) / 100) * height
      return { top, bottom: top + (this === title ? height * 0.1 : 30), height: 30 } as DOMRect
    })
    return height
  }
  const mark = () => [...document.querySelectorAll<HTMLElement>('[aria-hidden] > div')].at(-1)!
  const left = () => parseFloat(mark().style.left)
  const top = () => parseFloat(mark().style.top)

  it('steps off the title at once, stays whole, and keeps wandering clear of it', () => {
    vi.useFakeTimers()
    const height = layout(390)
    vi.spyOn(Math, 'random').mockReturnValue(0.08) // draws 12.4%: on the title
    render(<MovingWatermark fixed raised text="Fixture · 01000000001" intervalMs={4500} />)
    const clear = () => expect(top() / 100 * height + 30 <= height * 0.1 || top() / 100 * height >= height * 0.2).toBe(true)
    clear()
    expect(mark().style.transition).toBe('none')
    act(() => { vi.advanceTimersByTime(4500) })
    clear()
    expect(mark().style.opacity).toBe('0.75')
    expect(mark()).toHaveTextContent('Fixture · 01000000001')
  })

  it('steps off as soon as the name arrives, without waiting for a timer', () => {
    vi.useFakeTimers()
    const height = layout(390)
    const { rerender } = render(<MovingWatermark fixed raised text="" />)
    rerender(<MovingWatermark fixed raised text="Fixture" />)
    expect(top() / 100 * height).toBeGreaterThanOrEqual(height * 0.2)
  })

  it('is placed as before on a wider screen and on a lecture', () => {
    layout(1440)
    render(<MovingWatermark fixed raised text="Fixture" />)
    expect(top()).toBe(14)
    cleanup()
    window.innerWidth = 390
    render(<MovingWatermark raised text="Fixture" />)
    expect(top()).toBe(14)
  })

  it('with ui_v2 off, at 390px, the same random numbers give the same places as ever', () => {
    vi.useFakeTimers()
    layout(390)
    const draws = [0.5, 0.08, 0.9, 0.01]
    let n = 0
    vi.spyOn(Math, 'random').mockImplementation(() => draws[n++ % draws.length])
    render(<MovingWatermark fixed text="Fixture" intervalMs={4500} />)
    const glide = 'left 2700ms ease-in-out, top 2700ms ease-in-out'
    expect([left(), top()]).toEqual([12, 14]) // on the title, and it stays there
    expect(mark().style.transition).toBe(glide)
    for (const [x, y] of [[0.5, 0.08], [0.9, 0.01]]) {
      act(() => { vi.advanceTimersByTime(4500) })
      expect(left()).toBeCloseTo(4 + x * 72)
      expect(top()).toBeCloseTo(6 + y * 80)
      expect(mark().style.transition).toBe(glide)
    }
  })
})
