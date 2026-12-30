/**
 * VStream lectures: their hosted player in an iframe, driven by our controls over postMessage (their guide's
 * "iframe events": messages `{source: 'vstream-player', version: 1, type, ...}` from the player, commands
 * `{source: 'vstream-host', command: 'play'|'pause'|'seek', time}` to it). The message fields have not been checked
 * against the real player yet (docs/VSTREAM_VIDEO.md); anything unexpected is ignored.
 *
 * The address carries a short-lived token for this student (GET .../vstream/). It is renewed before it expires, or when
 * the player says it can recover, and the video goes on from the same second.
 */
import type { Engine, EngineState } from './engines'

export interface VStreamTicket { status: string; embed_url?: string; token_expires_at?: string }
export type FetchVStreamTicket = () => Promise<VStreamTicket>

type Emit = (patch: Partial<EngineState>) => void
const RENEW_AT = 0.8
const MIN_RENEW_MS = 30_000

export function vstreamEngine(host: HTMLElement, fetchTicket: FetchVStreamTicket, emit: Emit): Engine {
  let frame: HTMLIFrameElement | null = null
  let origin = ''
  let current = 0
  let playing = false
  let destroyed = false
  let timer: number | undefined
  let loading = false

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
      if (current > 1) url.searchParams.set('t', String(Math.floor(current)))
      origin = url.origin
      if (!frame) {
        frame = document.createElement('iframe')
        frame.allow = 'autoplay; fullscreen; encrypted-media'
        frame.referrerPolicy = 'strict-origin-when-cross-origin'
        frame.setAttribute('tabindex', '-1')
        frame.style.border = '0'
        frame.style.pointerEvents = 'none' // our controls only, as for the other embeds
        frame.addEventListener('load', () => emit({ ready: true }))
        host.appendChild(frame)
      }
      frame.src = url.toString()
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
    const d = e.data as { source?: unknown; version?: unknown; type?: unknown; currentTime?: unknown; duration?: unknown; recoverable?: unknown }
    if (!d || d.source !== 'vstream-player' || d.version !== 1) return
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
    const time = num(d.currentTime)
    const duration = num(d.duration)
    if (time !== undefined) current = time
    const patch: Partial<EngineState> = {}
    if (time !== undefined) patch.current = time
    if (duration !== undefined) patch.duration = duration
    if (d.type === 'ready') { patch.ready = true; if (playing) send('play') }
    else if (d.type === 'play') patch.playing = playing = true
    else if (d.type === 'pause' || d.type === 'ended') patch.playing = playing = false
    else if (d.type === 'vstream:security_event' && d.recoverable === true) void load()
    else if (d.type === 'error') patch.error = 'playback'
    emit(patch)
  }

  window.addEventListener('message', onMessage)
  void load()

  return {
    play: () => send('play'),
    pause: () => send('pause'),
    seek: (s) => { current = Math.max(0, s); send('seek', current); emit({ current }) },
    // the guide documents play, pause and seek only: sound, speed and quality are not ours to set
    setVolume: () => {},
    setMuted: () => {},
    setRate: () => {},
    setLevel: () => {},
    destroy: () => { destroyed = true; window.clearTimeout(timer); window.removeEventListener('message', onMessage); frame?.remove() },
  }
}
