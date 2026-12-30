import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MovingWatermark } from './Watermark'
import { clearTop } from './watermarkPlacement'

// a 1000px tall phone, a title from 100px to 200px, a 30px mark
const zones = [{ top: 100, bottom: 200 }]
const hides = (y: number) => y * 10 < 200 && y * 10 + 30 > 100

describe('clearTop', () => {
  it('leaves a mark that hides nothing where it is, and changes nothing with no zones', () => {
    expect(clearTop(50, 30, 1000, zones)).toBe(50)
    for (const y of [6, 14, 40, 86]) expect(clearTop(y, 30, 1000, [])).toBe(y)
  })

  it('every draw lands off the title, inside the band, and still spread out', () => {
    const out = Array.from({ length: 81 }, (_, i) => clearTop(6 + i, 30, 1000, zones))
    for (const y of out) {
      expect(hides(y)).toBe(false)
      expect(y).toBeGreaterThanOrEqual(6)
      expect(y).toBeLessThanOrEqual(86)
    }
    expect(new Set(out.map((y) => y.toFixed(2))).size).toBeGreaterThan(70)
  })

  it('keeps the draw when the whole band is taken: the mark is never pushed off screen', () => {
    expect(clearTop(40, 30, 1000, [{ top: 0, bottom: 1000 }])).toBe(40)
  })
})

describe('the exam mark on a phone', () => {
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
  const top = () => parseFloat(mark().style.top)

  it('steps off the title at once, stays whole, and keeps wandering clear of it', () => {
    vi.useFakeTimers()
    const height = layout(390)
    vi.spyOn(Math, 'random').mockReturnValue(0.08) // draws 12.4%: on the title
    render(<MovingWatermark fixed text="Fixture · 01000000001" intervalMs={4500} />)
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
    const { rerender } = render(<MovingWatermark fixed text="" />)
    rerender(<MovingWatermark fixed text="Fixture" />)
    expect(top() / 100 * height).toBeGreaterThanOrEqual(height * 0.2)
  })

  it('is placed as before on a wider screen and on a lecture', () => {
    layout(1440)
    render(<MovingWatermark fixed text="Fixture" />)
    expect(top()).toBe(14)
    cleanup()
    window.innerWidth = 390
    render(<MovingWatermark text="Fixture" />)
    expect(top()).toBe(14)
  })
})
