import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LectureVideo } from '@/types/api'

/* An EXTERNAL "other URL" lecture that is an HLS playlist (.m3u8) plays through hls.js, like an upload's stream,
   and is renewed when the page provides PlaybackRenewal and the server hands back a new URL. Every other source is
   played exactly as before. jsdom has no MediaSource: hls.js is a recording fake. */

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))
const media = HTMLMediaElement.prototype
Object.defineProperty(media, 'load', { configurable: true, value: () => {} })
Object.defineProperty(media, 'play', { configurable: true, value: () => Promise.resolve() })
Object.defineProperty(media, 'pause', { configurable: true, value: () => {} })

const instances: FakeHls[] = []
class FakeHls {
  static isSupported = () => true
  static Events = { MANIFEST_PARSED: 'manifestParsed', LEVEL_SWITCHED: 'levelSwitched', ERROR: 'error' }
  static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' }
  config: Record<string, unknown> = {}
  levels: unknown[] = []
  currentLevel = -1
  autoLevelEnabled = true
  handlers: Record<string, (e: unknown, d: unknown) => void> = {}
  loadSource = vi.fn()
  attachMedia = vi.fn()
  startLoad = vi.fn()
  recoverMediaError = vi.fn()
  destroy = vi.fn()
  constructor() { instances.push(this) }
  on(ev: string, fn: (e: unknown, d: unknown) => void) { this.handlers[ev] = fn }
  fail(code?: number) { this.handlers.error?.('error', { fatal: true, type: 'networkError', ...(code ? { response: { code } } : {}) }) }
}
vi.mock('hls.js', () => ({ default: FakeHls }))

const { ProtectedPlayer } = await import('./ProtectedPlayer')
const { screen } = await import('@testing-library/react')
const { PlaybackRenewalContext, RENEW_AFTER_MS } = await import('./sourceRenewal')
const { isHlsUrl, externalSource } = await import('./externalHls')

const other = (url: string): LectureVideo => ({ source: 'EXTERNAL', provider: 'OTHER', external_id: '', url })
const STREAM = 'https://cdn.provider.test/v/abc/master.m3u8?token=t0&expires=1'

afterEach(() => { cleanup(); vi.useRealTimers(); instances.length = 0 })

function mount(video: LectureVideo, fetchSource?: () => Promise<{ hls: string | null; url: string | null } | null>) {
  const player = <ProtectedPlayer video={video} watermark="Fixture · 01000000001" />
  const utils = render(fetchSource
    ? <PlaybackRenewalContext.Provider value={fetchSource}>{player}</PlaybackRenewalContext.Provider>
    : player)
  return { ...utils, video: utils.container.querySelector('video')! }
}

describe('isHlsUrl / externalSource', () => {
  it('an .m3u8 path is HLS, whatever the query string or case; anything else is not', () => {
    expect(isHlsUrl(STREAM)).toBe(true)
    expect(isHlsUrl('https://cdn.test/a/INDEX.M3U8')).toBe(true)
    expect(isHlsUrl('https://cdn.test/a.mp4')).toBe(false)
    expect(isHlsUrl('https://cdn.test/a.mp4?f=x.m3u8')).toBe(false)
    expect(isHlsUrl('https://cdn.test/a.m3u8.mp4')).toBe(false)
    expect(isHlsUrl('')).toBe(false)
    expect(isHlsUrl(null)).toBe(false)
    expect(externalSource(STREAM)).toEqual({ hls: STREAM, url: null })
    expect(externalSource('https://cdn.test/a.mp4')).toEqual({ hls: null, url: 'https://cdn.test/a.mp4' })
  })
})

// fake timers drive the moving watermark's interval too: a busy machine needs more than the default 5 s
describe('ProtectedPlayer: an external HLS playlist', { timeout: 20000 }, () => {
  it('plays through hls.js (not video.src, which only Safari plays)', () => {
    const { video } = mount(other(STREAM))
    expect(instances).toHaveLength(1)
    expect(instances[0].loadSource).toHaveBeenCalledWith(STREAM)
    expect(instances[0].attachMedia).toHaveBeenCalledWith(video)
    expect(video.getAttribute('src')).toBeNull()
  })

  it('an external MP4 still goes to video.src, no hls.js (unchanged)', () => {
    const { video } = mount(other('https://videos.example.test/a.mp4'))
    expect(instances).toHaveLength(0)
    expect(video.getAttribute('src')).toBe('https://videos.example.test/a.mp4')
  })

  it("an upload's stream still plays through hls.js from video.hls (unchanged)", () => {
    const upload: LectureVideo = { source: 'UPLOAD', provider: 'OTHER', external_id: '', url: null, hls: 'https://api.test/api/media/hls/1/index.m3u8?t=1' }
    mount(upload)
    expect(instances[0].loadSource).toHaveBeenCalledWith(upload.hls)
  })

  it('a refused stream is renewed with the fresh URL from the server, in the same hls.js instance', async () => {
    const fresh = STREAM.replace('t0', 't1')
    const fetchSource = vi.fn(async () => ({ hls: fresh, url: null }))
    mount(other(STREAM), fetchSource)
    await act(async () => { instances[0].fail() })
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(instances).toHaveLength(1)
    expect(instances[0].loadSource).toHaveBeenLastCalledWith(fresh)
  })

  it('renews on the 50-minute timer when the server signs the URL', async () => {
    vi.useFakeTimers()
    let n = 0
    const fetchSource = vi.fn(async () => ({ hls: STREAM.replace('t0', `t${++n}`), url: null }))
    mount(other(STREAM), fetchSource)
    await act(async () => { await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS) })
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(instances[0].loadSource).toHaveBeenLastCalledWith(STREAM.replace('t0', 't1'))
  })

  it('a URL the server does not sign (same URL back): no reload, renewal stops, a failure without a status reloads as before', async () => {
    vi.useFakeTimers()
    const fetchSource = vi.fn(async () => ({ hls: STREAM, url: null }))
    mount(other(STREAM), fetchSource)
    await act(async () => { await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS) })
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(instances[0].loadSource).toHaveBeenCalledTimes(1) // only the first load
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60 * 1000) }) // a timer retry would come after 1 min
    expect(fetchSource).toHaveBeenCalledTimes(1) // stopped: no retries every minute, no timer
    await act(async () => { instances[0].fail(); await vi.advanceTimersByTimeAsync(0) })
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(instances[0].startLoad).toHaveBeenCalledTimes(1) // the old retry path
  })

  it('a refused stream (403) whose renewal brings the same URL back: the usual error, no reload', async () => {
    const fetchSource = vi.fn(async () => ({ hls: STREAM, url: null }))
    mount(other(STREAM), fetchSource)
    await act(async () => { instances[0].fail(403) })
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(instances[0].startLoad).not.toHaveBeenCalled()
    expect(instances[0].loadSource).toHaveBeenCalledTimes(1)
    expect(screen.getByText('player.error')).toBeTruthy()
  })

  it('an external MP4 under a renewal provider is never renewed (timer or failure)', async () => {
    vi.useFakeTimers()
    const fetchSource = vi.fn(async () => ({ hls: null, url: 'https://videos.example.test/b.mp4' }))
    const { video } = mount(other('https://videos.example.test/a.mp4'), fetchSource)
    await act(async () => { await vi.advanceTimersByTimeAsync(RENEW_AFTER_MS + 1000) })
    await act(async () => { video.dispatchEvent(new Event('error')) })
    expect(fetchSource).not.toHaveBeenCalled()
    expect(video.getAttribute('src')).toBe('https://videos.example.test/a.mp4')
  })
})
