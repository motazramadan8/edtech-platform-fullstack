import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/* The lecture watermark's place (docs/design/redesign.md §4.1): always the child of the player wrapper, the element
   every fullscreen path uses. Without `raisedWatermark` the player is exactly the current one; with it (ui_v2) the
   layer's z-index is above the controls bar and the error overlay, and the wrapper isolates its stacking. */

const lang = vi.hoisted(() => ({ prefix: '' }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => lang.prefix + k }) }))
// jsdom has no media pipeline: the engine's destroy() calls load()
Object.defineProperty(HTMLMediaElement.prototype, 'load', { configurable: true, value: () => {} })

const { ProtectedPlayer } = await import('./ProtectedPlayer')
const { PlaybackRenewalContext, VStreamTicketContext } = await import('./sourceRenewal')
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
  const noTicket = async () => ({ status: 'PROCESSING' })
  const vstream = (overlay: string | null = null) => (
    <VStreamTicketContext.Provider value={noTicket}>
      <ProtectedPlayer video={{ ...video, source: 'VSTREAM' }} watermark="Fixture · 01000000001" interactive={{ overlay }} />
    </VStreamTicketContext.Provider>)

  it('leaves every control to VStream but full screen, which steps aside for a question', () => {
    const { container, rerender } = render(vstream())
    const controls = () => [...container.querySelectorAll('button[aria-label^="player."], input')].map((el) => el.getAttribute('aria-label'))
    expect(controls()).toEqual(['player.fullscreen'])
    rerender(vstream('the question'))
    expect(controls()).toEqual([])
    expect(container.querySelector('[data-testid="fill-cover"]')).toBeNull()
  })

  it('shows one bar, theirs: our full screen lies unseen over theirs, and is seen where their bar is not', async () => {
    const { container, getByLabelText, getByTestId, rerender } = await ready()
    const seen = (name: string) => !getByLabelText(name).querySelector('[data-testid="full-icon"]')?.className.includes('opacity-0')
    expect(seen('player.fullscreen')).toBe(false)
    expect(getByTestId('fill-cover')).toBeTruthy()
    fireEvent.click(getByLabelText('player.fullscreen'))
    expect(seen('player.exitFullscreen')).toBe(false)
    rerender(lecture('the question'))
    expect(container.textContent).toContain('the question')
    expect(seen('player.exitFullscreen')).toBe(true)
  })

  it('always shows the way out of full screen, also before their player is there', () => {
    const { getByLabelText } = render(vstream())
    fireEvent.click(getByLabelText('player.fullscreen'))
    expect(getByLabelText('player.exitFullscreen').querySelector('span')).toBeNull()
  })

  /** their player spoke: the lecture is ready, and our full-screen button is there */
  const readyTicket = async () => ({ status: 'READY', embed_url: 'https://player.test/p?token=a' })
  const lecture = (overlay: string | null) => (
    <VStreamTicketContext.Provider value={readyTicket}>
      <ProtectedPlayer video={{ ...video, source: 'VSTREAM' }} watermark="Fixture · 01000000001" interactive={{ overlay }} />
    </VStreamTicketContext.Provider>)
  async function ready() {
    const view = render(lecture(null))
    await waitFor(() => expect(view.container.querySelector('iframe')).not.toBeNull())
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://player.test', source: view.container.querySelector('iframe')!.contentWindow,
        data: { source: 'vstream-player', version: 1, event: 'ready', currentTime: 0, duration: 30 },
      }))
    })
    return view
  }

  it('hears a mouse on the spot over their button, also when it came into the corner unseen', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    try {
      const { container, getByTestId } = await ready()
      vi.useFakeTimers()
      act(() => {
        window.dispatchEvent(new MessageEvent('message', {
          origin: 'https://player.test', source: container.querySelector('iframe')!.contentWindow,
          data: { source: 'vstream-player', version: 1, event: 'play', currentTime: 1, duration: 30, paused: false },
        }))
      })
      act(() => { vi.advanceTimersByTime(2300) })
      expect(getByTestId('fill-cover').className).toContain('opacity-0')
      fireEvent.mouseMove(getByTestId('fill-cover'))
      expect(getByTestId('fill-cover').className).not.toContain('opacity-0')
    } finally { vi.useRealTimers(); vi.unstubAllGlobals() }
  })

  it('puts the whole box in full screen, with the watermark in it, never their frame', async () => {
    const asked: Element[] = []
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { configurable: true, value: async function (this: Element) { asked.push(this) } })
    try {
      const { container, getByLabelText } = await ready()
      fireEvent.click(getByLabelText('player.fullscreen'))
      expect(asked).toEqual([container.firstElementChild])
      expect(asked[0].textContent).toContain('01000000001')
    } finally { Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen') }
  })

  it('fills the page where a box cannot go full screen (iPhone), and comes back', async () => {
    const { container, getByLabelText } = await ready()
    const box = container.firstElementChild!
    const frame = container.querySelector('iframe')
    fireEvent.click(getByLabelText('player.fullscreen'))
    expect(box.className).toContain('fixed')
    expect(document.body.style.overflow).toBe('hidden')
    expect(box.textContent).toContain('01000000001')
    fireEvent.click(getByLabelText('player.exitFullscreen'))
    expect(box.className).not.toContain('fixed')
    expect(document.body.style.overflow).toBe('')
    fireEvent.click(getByLabelText('player.fullscreen'))
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(box.className).not.toContain('fixed')
    expect(container.querySelector('iframe')).toBe(frame) // the video was never loaded again
  })

  it('shows a question in full screen, without leaving it', () => {
    const exit = vi.fn(async () => {})
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit })
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: document.body })
    const { container, rerender, getByText } = render(vstream())
    rerender(vstream('the question'))
    expect(container.firstElementChild!.contains(getByText('the question'))).toBe(true)
    expect(exit).not.toHaveBeenCalled()
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
  })

  it('other sources keep our controls', () => {
    const { container } = render(<ProtectedPlayer video={video} watermark="x" />)
    expect(container.querySelector('[aria-label="player.settings"]')).not.toBeNull()
  })

  it('draws our watermark until VStream confirmed its own, and whenever it does not', async () => {
    for (const [answer, ours] of [[true, false], [false, true], [undefined, true]] as const) {
      const { container, unmount } = render(
        <VStreamTicketContext.Provider value={async () => ({ status: 'READY', embed_url: 'https://player.test/p?token=a', watermarked: answer })}>
          <ProtectedPlayer video={{ ...video, source: 'VSTREAM' }} watermark="Fixture · 01000000001" />
        </VStreamTicketContext.Provider>)
      expect(container.textContent).toContain('01000000001') // before the answer
      await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull())
      expect(container.textContent!.includes('01000000001')).toBe(ours)
      unmount()
    }
  })
})

describe('ProtectedPlayer: a language switch', () => {
  const renewal = async () => null
  afterEach(() => { lang.prefix = ''; vi.restoreAllMocks() })

  it('never starts the player anew', async () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load') // what destroying the engine calls
    const { rerender, unmount } = render(<ProtectedPlayer video={video} watermark="x" />)
    const before = load.mock.calls.length
    lang.prefix = 'en:'
    rerender(<ProtectedPlayer video={video} watermark="x" />)
    expect(load).toHaveBeenCalledTimes(before)
    unmount()
    expect(load.mock.calls.length).toBeGreaterThan(before)
  })

  describe('an upload whose lecture is fetched again while it plays', () => {
    const view = (over: object) => (
      <PlaybackRenewalContext.Provider value={renewal}>
        <ProtectedPlayer video={{ ...video, source: 'UPLOAD', hls: null, url: '/a.mp4?sig=1', version: 'one', ...over }} watermark="x" />
      </PlaybackRenewalContext.Provider>)
    const element = (c: HTMLElement) => c.querySelector('video')!
    const shown = (c: HTMLElement) => [...c.querySelectorAll('[aria-label="player.pause"], [aria-label="player.play"]')].map((b) => b.getAttribute('aria-label'))
    function playing() {
      const view1 = render(view({}))
      fireEvent.play(element(view1.container))
      expect(shown(view1.container)).toContain('player.pause')
      return view1
    }

    it('goes on with a new signature, also from a server that sends no version', () => {
      const load = vi.spyOn(HTMLMediaElement.prototype, 'load')
      const { container, rerender } = playing()
      const before = element(container)
      const loads = load.mock.calls.length
      rerender(view({ url: '/a.mp4?sig=2' }))
      rerender(view({ url: '/a.mp4?sig=3', version: undefined }))
      expect(element(container)).toBe(before)
      expect(load).toHaveBeenCalledTimes(loads)
      expect(shown(container)).toContain('player.pause')
    })

    it.each([
      ['the teacher replaced it', { url: '/b.mp4?sig=4', version: 'two' }],
      ['its stream became ready', { url: null, hls: '/a/master.m3u8', version: 'three' }],
    ])('gets a fresh player that can be played, and the old one is heard no more: %s', (_, over) => {
      const { container, rerender } = playing()
      const old = element(container)
      rerender(view(over))
      expect(element(container)).not.toBe(old)
      expect(shown(container)).not.toContain('player.pause')
      expect(shown(container)).toContain('player.play')
      fireEvent.play(old)
      expect(shown(container)).not.toContain('player.pause')
      fireEvent.play(element(container))
      expect(shown(container)).toContain('player.pause')
    })
  })

  it('keeps the VStream frame and names it in the new language', async () => {
    const ask = vi.fn(async () => ({ status: 'READY', embed_url: 'https://player.test/p?token=a' }))
    const view = () => (
      <VStreamTicketContext.Provider value={ask}>
        <ProtectedPlayer video={{ ...video, source: 'VSTREAM' }} watermark="x" />
      </VStreamTicketContext.Provider>)
    const { container, rerender } = render(view())
    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull())
    const frame = container.querySelector('iframe')!
    lang.prefix = 'en:'
    rerender(view())
    expect(container.querySelector('iframe')).toBe(frame)
    expect(frame.title).toBe('en:player.frameTitle')
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
