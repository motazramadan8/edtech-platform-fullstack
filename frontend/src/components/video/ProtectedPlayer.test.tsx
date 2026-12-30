import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/* The lecture watermark's place (docs/design/redesign.md §4.1): always the child of the player wrapper, the element
   every fullscreen path uses. Without `raisedWatermark` the player is exactly the current one; with it (ui_v2) the
   layer's z-index is above the controls bar and the error overlay, and the wrapper isolates its stacking. */

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
// jsdom has no media pipeline: the engine's destroy() calls load()
Object.defineProperty(HTMLMediaElement.prototype, 'load', { configurable: true, value: () => {} })

const { ProtectedPlayer } = await import('./ProtectedPlayer')
const { VStreamTicketContext } = await import('./sourceRenewal')
const video = { source: 'EXTERNAL' as const, provider: 'OTHER' as const, external_id: '', url: 'data:,' }
const zOf = (cls: string) => Number(/(?:^|\s)z-(?:\[(\d+)\]|(\d+))(?:\s|$)/.exec(cls)?.slice(1).find(Boolean) ?? 0)

afterEach(cleanup)

function parts(container: HTMLElement) {
  const wrapper = container.querySelector<HTMLElement>('video')!.parentElement!
  const wm = [...wrapper.children].find((el) => el.getAttribute('aria-hidden') !== null && el.querySelector('.grid-cols-3')) as HTMLElement
  return { wrapper, wm }
}

describe('ProtectedPlayer watermark layer', () => {
  it('current player: the watermark is the wrapper child at z-30, no isolation (unchanged)', () => {
    const { container } = render(<ProtectedPlayer video={video} watermark="Fixture · 01000000001" />)
    const { wrapper, wm } = parts(container)
    expect(wm.className).toBe('absolute inset-0 z-30 overflow-hidden pointer-events-none select-none')
    expect(wrapper.className).not.toContain('isolate')
    expect(wrapper.className).toContain('relative aspect-video rounded-2xl')
  })

  it('ui_v2: the same wrapper child, above every other player layer (controls bar and error overlay are z-40)', () => {
    const { container } = render(<ProtectedPlayer video={video} watermark="Fixture · 01000000001" raisedWatermark />)
    const { wrapper, wm } = parts(container)
    expect(wm.parentElement).toBe(wrapper)
    expect(wm.className).toBe('absolute inset-0 z-50 overflow-hidden pointer-events-none select-none')
    expect(wrapper.className).toContain('isolate')
    const others = [...wrapper.children].filter((el) => el !== wm).map((el) => zOf(el.className))
    expect(Math.max(...others)).toBeLessThan(zOf(wm.className))
    expect(wm.querySelectorAll('.grid-cols-3 > span')).toHaveLength(24)
  })
})

describe('ProtectedPlayer: VStream', () => {
  it('leaves the watermark to VStream and shows no control its player cannot follow', () => {
    const { container, queryByLabelText, queryAllByLabelText } = render(
      <VStreamTicketContext.Provider value={async () => ({ status: 'PROCESSING' })}>
        <ProtectedPlayer video={{ ...video, source: 'VSTREAM' }} watermark="Fixture · 01000000001" />
      </VStreamTicketContext.Provider>)
    expect(container.textContent).not.toContain('01000000001')
    for (const name of ['player.mute', 'player.volume', 'player.settings']) expect(queryByLabelText(name)).toBeNull()
    expect(queryAllByLabelText('player.play').length).toBeGreaterThan(0)
  })
})
