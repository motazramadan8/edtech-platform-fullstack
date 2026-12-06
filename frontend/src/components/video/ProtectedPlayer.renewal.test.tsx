import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LectureVideo } from '@/types/api'

/* SEC-7: the lecture player swaps renewed signed URLs into the same <video>. Position, play state and speed are
   kept, the watermark layer and the player wrapper are the same nodes (no remount, fullscreen untouched), and a
   refused media request is retried once before the usual error. jsdom has no media pipeline: the element's state
   is driven by hand. */

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
const media = HTMLMediaElement.prototype
Object.defineProperty(media, 'load', { configurable: true, value: () => {} })
const play = vi.fn(function (this: HTMLMediaElement) { setMedia(this, { paused: false }); return Promise.resolve() })
Object.defineProperty(media, 'play', { configurable: true, value: play })
Object.defineProperty(media, 'pause', { configurable: true, value: function (this: HTMLMediaElement) { setMedia(this, { paused: true }) } })

function setMedia(el: HTMLMediaElement, props: Partial<Record<'currentTime' | 'paused' | 'readyState' | 'duration' | 'ended', number | boolean>>) {
  for (const [k, v] of Object.entries(props)) Object.defineProperty(el, k, { configurable: true, writable: true, value: v })
}

const { ProtectedPlayer } = await import('./ProtectedPlayer')
const { html5Engine } = await import('./engines')
const { PlaybackRenewalContext, RENEW_AFTER_MS } = await import('./sourceRenewal')

const upload: LectureVideo = { source: 'UPLOAD', provider: 'OTHER', external_id: '', url: 'https://api.example.test/api/media/f/t0/', hls: null }
const signed = (n: number) => ({ hls: null, url: `https://api.example.test/api/media/f/t${n}/` })

afterEach(() => { cleanup(); vi.useRealTimers(); play.mockClear() })

describe('html5Engine.swapSource (MP4 / native HLS)', () => {
  let video: HTMLVideoElement
  beforeEach(() => {
    video = document.createElement('video')
    setMedia(video, { currentTime: 0, paused: true, readyState: 0, duration: 7200, ended: false })
  })

  it('keeps position, play state and speed; the swap itself reports nothing to the player', () => {
    const emit = vi.fn()
    const engine = html5Engine(video, { url: signed(0).url }, emit, { onExpired: async () => false, onRecovered: () => {} })
    setMedia(video, { currentTime: 3700, paused: false, readyState: 4 })
    video.playbackRate = 1.5
    emit.mockClear()

    expect(engine.swapSource!(signed(1))).toBe(true)
    expect(video.getAttribute('src')).toBe(signed(1).url)
    // what a new source does on its own: pause, position 0, new metadata
    setMedia(video, { currentTime: 0, paused: true, readyState: 1 })
    video.playbackRate = 1
    for (const ev of ['pause', 'timeupdate', 'durationchange', 'ratechange']) video.dispatchEvent(new Event(ev))
    expect(emit).not.toHaveBeenCalled()

    video.dispatchEvent(new Event('loadedmetadata'))
    expect(video.currentTime).toBe(3700) // back to where the student was
    setMedia(video, { readyState: 3 })
    video.dispatchEvent(new Event('canplay'))
    expect(play).toHaveBeenCalledTimes(1)
    expect(video.playbackRate).toBe(1.5)
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ current: 3700, playing: true, rate: 1.5, ready: true }))
    expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ current: 0 }))
    expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ playing: false }))
  })

  it('a paused video stays paused at its position', () => {
    const emit = vi.fn()
    const engine = html5Engine(video, { url: signed(0).url }, emit, { onExpired: async () => false, onRecovered: () => {} })
    setMedia(video, { currentTime: 1200, paused: true, readyState: 4 })
    engine.swapSource!(signed(1))
    setMedia(video, { currentTime: 0, readyState: 1 })
    video.dispatchEvent(new Event('loadedmetadata'))
    expect(video.currentTime).toBe(1200)
    expect(play).not.toHaveBeenCalled()
    expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ current: 1200, playing: false }))
  })

  it('without renewal hooks an error is shown at once, as before', () => {
    const emit = vi.fn()
    html5Engine(video, { url: signed(0).url }, emit)
    video.dispatchEvent(new Event('error'))
    expect(emit).toHaveBeenCalledWith({ error: 'playback' })
  })
})

describe('ProtectedPlayer with PlaybackRenewal', () => {
  function mount(fetchSource: () => Promise<{ hls: string | null; url: string | null } | null>, raised = false) {
    const utils = render(
      <PlaybackRenewalContext.Provider value={fetchSource}>
        <ProtectedPlayer video={upload} watermark="Fixture · 01000000001" raisedWatermark={raised} />
      </PlaybackRenewalContext.Provider>,
    )
    const video = utils.container.querySelector('video')!
    const wrapper = video.parentElement!
    const watermark = [...wrapper.children].find((el) => el.querySelector('.grid-cols-3'))!
    return { ...utils, video, wrapper, watermark }
  }

  it('a refused media request renews once and plays on in the same element, watermark untouched', async () => {
    let n = 0
    const fetchSource = vi.fn(async () => signed(++n))
    const { video, wrapper, watermark, container } = mount(fetchSource)
    setMedia(video, { currentTime: 3650, paused: false, readyState: 4, duration: 7200 })

    await act(async () => { video.dispatchEvent(new Event('error')) })
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(video.getAttribute('src')).toBe(signed(1).url)
    expect(screen.queryByText('player.error')).toBeNull()
    // same nodes: nothing remounted, so fullscreen (on the wrapper) and the watermark layer are untouched
    expect(container.querySelector('video')).toBe(video)
    expect(watermark.isConnected && watermark.parentElement).toBe(wrapper)

    setMedia(video, { currentTime: 0, paused: true, readyState: 1 })
    await act(async () => { video.dispatchEvent(new Event('loadedmetadata')) })
    expect(video.currentTime).toBe(3650)

    // the renewed source fails too before it plays: the usual error, no second request
    await act(async () => { video.dispatchEvent(new Event('error')) })
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(screen.getByText('player.error')).toBeTruthy()
  })

  it('renews on the 50-minute timer without remounting; after playback resumes a later refusal renews again', async () => {
    vi.useFakeTimers()
    let n = 0
    const fetchSource = vi.fn(async () => signed(++n))
    const { video, watermark, wrapper } = mount(fetchSource, true)
    setMedia(video, { currentTime: 2990, paused: false, readyState: 4, duration: 7200 })

    await act(async () => { await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS) })
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(video.getAttribute('src')).toBe(signed(1).url)
    setMedia(video, { currentTime: 0, paused: true, readyState: 1 })
    await act(async () => { video.dispatchEvent(new Event('loadedmetadata')) })
    setMedia(video, { readyState: 4 })
    await act(async () => { video.dispatchEvent(new Event('canplay')) })
    expect(video.currentTime).toBe(2990)
    expect(play).toHaveBeenCalled()
    expect(watermark.parentElement).toBe(wrapper)
    expect(watermark.className).toContain('z-50') // the raised (ui_v2) layer, unchanged

    await act(async () => { video.dispatchEvent(new Event('playing')) })
    await act(async () => { video.dispatchEvent(new Event('error')) })
    expect(fetchSource).toHaveBeenCalledTimes(2)
    expect(video.getAttribute('src')).toBe(signed(2).url)
  })

  it('no provider: no renewal, the error shows at once (the player as it was)', async () => {
    const { container } = render(<ProtectedPlayer video={upload} watermark="Fixture · 01000000001" />)
    const video = container.querySelector('video')!
    expect(video.getAttribute('src')).toBe(upload.url)
    await act(async () => { video.dispatchEvent(new Event('error')) })
    expect(screen.getByText('player.error')).toBeTruthy()
  })

  it('external videos are never renewed', async () => {
    const fetchSource = vi.fn(async () => signed(1))
    const external: LectureVideo = { source: 'EXTERNAL', provider: 'OTHER', external_id: '', url: 'https://videos.example.test/a.mp4' }
    const { container } = render(
      <PlaybackRenewalContext.Provider value={fetchSource}>
        <ProtectedPlayer video={external} watermark="Fixture · 01000000001" />
      </PlaybackRenewalContext.Provider>,
    )
    await act(async () => { container.querySelector('video')!.dispatchEvent(new Event('error')) })
    expect(fetchSource).not.toHaveBeenCalled()
    expect(screen.getByText('player.error')).toBeTruthy()
  })
})

describe('html5Engine.swapSource on a slow network', () => {
  it('the safety timer gives the events back, and the position is still restored when the metadata arrives', () => {
    vi.useFakeTimers()
    const video = document.createElement('video')
    setMedia(video, { currentTime: 0, paused: true, readyState: 0, duration: 7200, ended: false })
    const emit = vi.fn()
    const engine = html5Engine(video, { url: signed(0).url }, emit, { onExpired: async () => false, onRecovered: () => {} })
    setMedia(video, { currentTime: 3700, paused: true, readyState: 4 })
    engine.swapSource!(signed(1))
    setMedia(video, { currentTime: 0, readyState: 0 })
    emit.mockClear()
    vi.advanceTimersByTime(15000)
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ playing: false, rate: 1 }))
    for (const [patch] of emit.mock.calls) expect(patch).not.toHaveProperty('current') // no jump to 0 reported
    video.dispatchEvent(new Event('timeupdate')) // still at 0: not reported
    for (const [patch] of emit.mock.calls) expect(patch).not.toHaveProperty('current')
    setMedia(video, { readyState: 1 })
    video.dispatchEvent(new Event('loadedmetadata'))
    expect(video.currentTime).toBe(3700)
  })

  it('a seek elsewhere before the slow source arrives drops the old position (no jump back later)', () => {
    vi.useFakeTimers()
    const video = document.createElement('video')
    setMedia(video, { currentTime: 0, paused: true, readyState: 0, duration: 7200, ended: false })
    const engine = html5Engine(video, { url: signed(0).url }, vi.fn(), { onExpired: async () => false, onRecovered: () => {} })
    setMedia(video, { currentTime: 3700, paused: true, readyState: 4 })
    engine.swapSource!(signed(1))
    setMedia(video, { currentTime: 0, readyState: 0 })
    vi.advanceTimersByTime(15000)
    setMedia(video, { currentTime: 5000 })
    video.dispatchEvent(new Event('seeking'))
    setMedia(video, { readyState: 1 })
    video.dispatchEvent(new Event('loadedmetadata'))
    expect(video.currentTime).toBe(5000)
  })
})
