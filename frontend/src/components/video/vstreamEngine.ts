/**
 * VStream lectures: their hosted player in an iframe, driven by our controls over postMessage. Checked against the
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

/** `watermarked`: VStream confirmed that its player draws this viewer's name and phone. */
export interface VStreamTicket { status: string; embed_url?: string; token_expires_at?: string; watermarked?: boolean }
export type FetchVStreamTicket = () => Promise<VStreamTicket>

type Emit = (patch: Partial<EngineState>) => void
const RENEW_AT = 0.8
const MIN_RENEW_MS = 30_000
const RETRY_MS = 60_000 // a renewal that failed is asked for again, while the present address still holds
const STALL_MS = 5_000
const BACKOFF_MS = [2_000, 6_000] // no address (VStream busy or out of reach): asked for again after these, then it says so
const MAX_WAIT_MS = 60_000
const SILENT_MS = 20_000 // no word from the player for this long after loading it: an error, not an endless wait

/** What a refused request says: whether asking again can help (not after a 403 or 404), and after how long at least. */
function refusal(error: unknown): { final: boolean; wait: number } {
  const { status, data } = (error ?? {}) as { status?: unknown; data?: { retry_after?: unknown } }
  const after = Number(data?.retry_after)
  return {
    final: typeof status === 'number' && status >= 400 && status < 500 && status !== 429,
    wait: Number.isFinite(after) && after > 0 ? after * 1000 : 0,
  }
}

export function vstreamEngine(host: HTMLElement, fetchTicket: FetchVStreamTicket, emit: Emit, title: string): Engine {
  let frame: HTMLIFrameElement | null = null
  let origin = ''
  let current = 0
  let playing = false
  let destroyed = false
  let timer: number | undefined
  let loading = false
  let silent: number | undefined
  let retried = false
  let expires = 0
  let stall: number | undefined
  let stalled = 0
  let tries = 0
  let wanted = false // told to play while the player was being loaded again: it could not hear it

  const send = (command: 'play' | 'pause' | 'seek', time?: number) =>
    frame?.contentWindow?.postMessage({ source: 'vstream-host', command, ...(time === undefined ? {} : { time }) }, origin)

  /** It should play and the time stands still (a bad connection, or their loader gave up): after 5 s it is sent to the
   *  same second again, after 15 s loaded again, once each and without a word, until it has moved on. */
  function watch() {
    window.clearTimeout(stall)
    if (destroyed || stalled > 1) return
    stall = window.setTimeout(() => {
      stalled += 1
      if (stalled === 1) { send('seek', current); send('play'); watch() }
      else if (playing) void load(true)
    }, stalled === 0 ? STALL_MS : 2 * STALL_MS)
  }

  /** `quiet`: the player on the page still works (a timed renewal). A failure is then never shown over it: it is asked
   *  for again until the address ends, and after that the player itself fails and is loaded again (`onMessage`). */
  async function load(quiet = false) {
    if (loading || destroyed) return
    loading = true
    window.clearTimeout(timer)
    try {
      const ticket = await fetchTicket()
      if (destroyed) return
      if (quiet && (ticket.status !== 'READY' || !ticket.embed_url)) { retryQuietly(); return }
      if (ticket.status !== 'READY' || !ticket.embed_url) {
        emit({ error: ticket.status === 'UPLOADING' || ticket.status === 'PROCESSING' ? 'preparing' : 'playback' })
        return
      }
      tries = 0
      const url = new URL(ticket.embed_url)
      url.searchParams.set('controls', '0') // ours are drawn over it
      if (current > 1) url.searchParams.set('t', String(Math.floor(current)))
      origin = url.origin
      if (!frame) {
        frame = document.createElement('iframe')
        frame.title = title
        frame.referrerPolicy = 'strict-origin-when-cross-origin'
        frame.setAttribute('tabindex', '-1')
        frame.style.border = '0'
        frame.style.pointerEvents = 'none' // our controls only, as for the other embeds
        host.appendChild(frame)
      }
      // not confirmed: ours is drawn over the frame, and the frame alone in full screen would leave it behind
      frame.allow = ticket.watermarked ? 'autoplay; fullscreen; encrypted-media' : 'autoplay; encrypted-media'
      emit({ watermarked: ticket.watermarked === true })
      frame.src = url.toString()
      window.clearTimeout(silent)
      silent = window.setTimeout(() => emit({ error: 'playback' }), SILENT_MS)
      expires = Date.parse(ticket.token_expires_at ?? '') || 0
      const left = expires - Date.now()
      if (left > 0) timer = window.setTimeout(() => void load(true), Math.max(MIN_RENEW_MS, left * RENEW_AT))
    } catch (error) {
      if (destroyed) return
      const { final, wait } = refusal(error)
      if (quiet) retryQuietly(wait)
      else if (!final && tries < BACKOFF_MS.length && wait <= MAX_WAIT_MS) {
        timer = window.setTimeout(() => void load(), Math.max(BACKOFF_MS[tries], wait))
        tries += 1
      } else { tries = 0; emit({ error: 'playback' }) }
    } finally {
      loading = false
    }
  }

  function retryQuietly(wait = 0) {
    const after = Math.max(RETRY_MS, wait)
    if (Date.now() + after < expires) timer = window.setTimeout(() => void load(true), after)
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
    if (moved) {
      if (playing && d.event === 'timeupdate' && time > current) { stalled = 0; watch() }
      current = time
    }
    const patch: Partial<EngineState> = { ready: true, error: null }
    if (moved) patch.current = time
    if (duration) patch.duration = duration
    if (typeof d.muted === 'boolean') patch.muted = d.muted
    if (d.event === 'ready') { if (playing || wanted) send('play') }
    else if (d.event === 'play') { wanted = false; patch.playing = playing = true; watch() }
    else if (d.event === 'pause' || d.event === 'ended') { patch.playing = playing = false; stalled = 0; window.clearTimeout(stall) }
    else if (d.event === 'timeupdate' && playing) retried = false
    emit(patch)
  }

  window.addEventListener('message', onMessage)
  void load()

  return {
    play: () => { wanted = true; send('play'); stalled = 0; watch() },
    pause: () => { wanted = false; window.clearTimeout(stall); send('pause') },
    seek: (s) => { current = Math.max(0, s); send('seek', current); emit({ current }) },
    // the guide documents play, pause and seek only: sound, speed and quality are not ours to set
    setVolume: () => {},
    setMuted: () => {},
    setRate: () => {},
    setLevel: () => {},
    destroy: () => { destroyed = true; window.clearTimeout(timer); window.clearTimeout(silent); window.clearTimeout(stall); window.removeEventListener('message', onMessage); frame?.remove() },
  }
}
