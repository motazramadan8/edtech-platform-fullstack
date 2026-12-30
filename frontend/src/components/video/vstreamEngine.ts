/**
 * VStream lectures: their hosted player in an iframe with ITS controls (speed, quality, volume, full screen);
 * ours are not drawn. Our page follows it over postMessage (progress, chapters, in-video questions). Checked against the
 * real player (docs/VSTREAM_VIDEO.md): it sends `{source: 'vstream-player', version: 1, event, currentTime, duration,
 * paused, muted, errorCode?}` and takes `{source: 'vstream-host', command: 'play'|'pause'|'seek', time}`.
 * Anything else is ignored.
 *
 * The address carries a short-lived token for this student (GET .../vstream/). It is renewed before it expires, or when
 * the player fails (once, until it plays again), and the video goes on from the same second.
 *
 * Ready means that the player itself spoke. The frame's `load` event says nothing: it also fires when the browser
 * refused the frame (their frame-ancestors names VSTREAM_ALLOWED_DOMAIN), which showed a dead grey player.
 */
import type { Engine, EngineState } from './engines'

export interface VStreamTicket { status: string; embed_url?: string; token_expires_at?: string }
export type FetchVStreamTicket = () => Promise<VStreamTicket>

type Emit = (patch: Partial<EngineState>) => void
const RENEW_AT = 0.8
const MIN_RENEW_MS = 30_000
const SILENT_MS = 20_000 // no word from the player for this long after loading it: an error, not an endless wait

/** The client's brand colour on this page and theme, as their `color` parameter takes it: six hex digits. */
export function brandColor(el: Element): string | null {
  const css = getComputedStyle(el)
  const value = (css.getPropertyValue('--ui-primary-ink') || css.getPropertyValue('--brand-primary')).trim()
  return /^#[0-9a-f]{6}$/i.test(value) ? value.slice(1) : null
}

export function vstreamEngine(host: HTMLElement, fetchTicket: FetchVStreamTicket, emit: Emit): Engine {
  let frame: HTMLIFrameElement | null = null
  let origin = ''
  let current = 0
  let playing = false
  let destroyed = false
  let timer: number | undefined
  let loading = false
  let silent: number | undefined
  let retried = false
  let color: string | null = null

  const send = (command: 'play' | 'pause' | 'seek', time?: number) =>
    frame?.contentWindow?.postMessage({ source: 'vstream-host', command, ...(time === undefined ? {} : { time }) }, origin)

  async function load() {
    if (loading || destroyed) return
    loading = true
    window.clearTimeout(timer)
    try {
      const ticket = await fetchTicket()
      if (destroyed) return
      if (ticket.status !== 'READY' || !ticket.embed_url) {
        emit({ error: ticket.status === 'UPLOADING' || ticket.status === 'PROCESSING' ? 'preparing' : 'playback' })
        return
      }
      const url = new URL(ticket.embed_url)
      color = brandColor(host)
      if (color) url.searchParams.set('color', color) // never their purple
      if (current > 1) url.searchParams.set('t', String(Math.floor(current)))
      origin = url.origin
      if (!frame) {
        frame = document.createElement('iframe')
        // no picture-in-picture: its window shows the bare video, without the watermark drawn over it
        frame.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture 'none'"
        frame.referrerPolicy = 'strict-origin-when-cross-origin'
        frame.style.border = '0'
        host.appendChild(frame)
      }
      frame.src = url.toString()
      window.clearTimeout(silent)
      silent = window.setTimeout(() => emit({ error: 'playback' }), SILENT_MS)
      const left = Date.parse(ticket.token_expires_at ?? '') - Date.now()
      if (left > 0) timer = window.setTimeout(() => void load(), Math.max(MIN_RENEW_MS, left * RENEW_AT))
    } catch {
      if (!destroyed) emit({ error: 'playback' })
    } finally {
      loading = false
    }
  }

  function onMessage(e: MessageEvent) {
    if (!frame || e.origin !== origin || e.source !== frame.contentWindow) return
    const d = e.data as { source?: unknown; version?: unknown; event?: unknown; currentTime?: unknown; duration?: unknown; muted?: unknown }
    if (!d || d.source !== 'vstream-player' || d.version !== 1) return
    window.clearTimeout(silent)
    if (d.event === 'error') {
      if (retried) emit({ error: 'playback' })
      else { retried = true; void load() }
      return
    }
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
    const time = num(d.currentTime)
    const duration = num(d.duration)
    // a reloaded player reports 0 until it has moved to `t`: that is not where the student is
    const moved = time !== undefined && !(d.event === 'ready' && time < current)
    if (moved) current = time
    const patch: Partial<EngineState> = { ready: true, error: null }
    if (moved) patch.current = time
    if (duration) patch.duration = duration
    if (typeof d.muted === 'boolean') patch.muted = d.muted
    if (d.event === 'ready') { if (playing) send('play') }
    else if (d.event === 'play') patch.playing = playing = true
    else if (d.event === 'pause' || d.event === 'ended') patch.playing = playing = false
    else if (d.event === 'timeupdate' && playing) retried = false
    emit(patch)
    if (d.event === 'pause') recolor()
  }

  // The theme changed: their player takes its colour from the address only, so it is loaded again at the same second,
  // but never while it plays (then at the next pause).
  const recolor = () => { if (frame && !playing && brandColor(host) !== color) void load() }
  const theme = new MutationObserver(recolor)
  theme.observe(document.documentElement, { attributes: true })
  window.addEventListener('message', onMessage)
  void load()

  return {
    play: () => send('play'),
    pause: () => send('pause'),
    seek: (s) => { current = Math.max(0, s); send('seek', current); emit({ current }) },
    // it takes play, pause and seek only: sound, speed and quality are set in its own controls
    setVolume: () => {},
    setMuted: () => {},
    setRate: () => {},
    setLevel: () => {},
    destroy: () => { destroyed = true; theme.disconnect(); window.clearTimeout(timer); window.clearTimeout(silent); window.removeEventListener('message', onMessage); frame?.remove() },
  }
}
