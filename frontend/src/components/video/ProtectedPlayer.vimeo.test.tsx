import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/* Vimeo is no longer a lecture video source (YouTube + upload). An existing Vimeo lecture still gets the Vimeo engine;
   where the site's CSP no longer allows player.vimeo.com the engine reports 'retired' and the player says the video
   is no longer available instead of offering a reload that cannot help. */
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
const h = vi.hoisted(() => ({ emit: null as null | ((p: object) => void) }))
vi.mock('./engines', async (orig) => {
  const real = await orig<typeof import('./engines')>()
  const engine = { play() {}, pause() {}, seek() {}, setVolume() {}, setMuted() {}, setRate() {}, setLevel() {}, destroy() {} }
  return { ...real, vimeoEngine: vi.fn((_host, _id, emit) => { h.emit = emit; return engine }) }
})

const { ProtectedPlayer } = await import('./ProtectedPlayer')
const engines = await import('./engines')
const vimeo = { source: 'EXTERNAL' as const, provider: 'VIMEO' as const, external_id: '76979871', url: 'https://vimeo.com/76979871' }

afterEach(() => { cleanup(); h.emit = null })

describe('ProtectedPlayer: an existing Vimeo lecture', () => {
  it('still uses the Vimeo engine', () => {
    render(<ProtectedPlayer video={vimeo} watermark="Fixture · 01000000001" />)
    expect(engines.vimeoEngine).toHaveBeenCalledWith(expect.any(HTMLElement), '76979871', expect.any(Function))
  })

  it("says the video is no longer available when its player cannot load ('retired'), without a reload button", () => {
    render(<ProtectedPlayer video={vimeo} watermark="Fixture · 01000000001" />)
    act(() => h.emit?.({ error: 'retired' }))
    expect(screen.getByText('player.sourceRetired')).toBeInTheDocument()
    expect(screen.queryByText('player.reload')).toBeNull()
  })

  it('a playback error keeps the usual message and reload', () => {
    render(<ProtectedPlayer video={vimeo} watermark="Fixture · 01000000001" />)
    act(() => h.emit?.({ error: 'playback' }))
    expect(screen.getByText('player.error')).toBeInTheDocument()
    expect(screen.getByText('player.reload')).toBeInTheDocument()
  })
})
