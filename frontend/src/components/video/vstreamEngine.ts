/**
 * VStream lectures: their hosted player in an iframe with ITS controls (speed, quality, volume, full screen);
 * ours are not drawn. Our page follows it over postMessage (progress, chapters, in-video questions). Checked against the
 * real player (docs/VSTREAM_VIDEO.md): it sends `{source: 'vstream-player', version: 1, event, currentTime, duration,
 * paused, muted, errorCode?}` and takes `{source: 'vstream-host', command: 'play'|'pause'|'seek', time}`.
 * Anything else is ignored.
 *
 * The address carries a short-lived token for this student (GET .../vstream/). It opens a player; an open
 * player goes on after the token's end (docs/VSTREAM_VIDEO.md). So before the token ends a new one is asked for, which
 * has the server check the access again, and kept: the player is not touched (loading it again stops the picture for 2 to
 * 3 seconds). It is loaded again, at the same second, only when it fails or stands still, or before its media address
 * ends. When the server says that the access ended (403, 404), the player goes.
 *
 * Ready means that the player itself spoke. The frame's `load` event says nothing: it also fires when the browser
 * refused the frame (their frame-ancestors names VSTREAM_ALLOWED_DOMAIN), which showed a dead grey player.
 */
import { contrast, mix } from '../../../../clients/brand-colors'
import type { Engine, EngineState } from './engines'

/** `expires_in`: seconds, so a device with a wrong clock renews in time too. `watermarked`: VStream confirmed that its player draws this viewer's name and phone. */
export interface VStreamTicket { status: string; embed_url?: string; token_expires_at?: string; expires_in?: number; watermarked?: boolean }
export type FetchVStreamTicket = () => Promise<VStreamTicket>

type Asked = { ticket: VStreamTicket; ends: number }
/** When the address ends, by this device's own clock. */
function endOf(ticket: VStreamTicket): number {
  const seconds = Number(ticket.expires_in)
  return seconds > 0 ? Date.now() + seconds * 1000 : Date.parse(ticket.token_expires_at ?? '') || 0
}

type Emit = (patch: Partial<EngineState>) => void
const RENEW_AT = 0.8
const MIN_RENEW_MS = 30_000
const PLAYER_LIFE_MS = 3.5 * 3_600_000 // the media address inside an open player names an end 4 hours after its start
const RETRY_MS = 60_000 // a renewal that failed is asked for again, while the present address still holds
const LATE_RETRY_MS = 5 * 60_000 // and after that: an open player goes on, so the access must still be checked
const STALL_MS = 5_000
const SETTLED_MS = 800
const BACKOFF_MS = [2_000, 6_000] // no address (VStream busy or out of reach): asked for again after these, then it says so
const MAX_WAIT_MS = 60_000
const SILENT_MS = 20_000 // no word from the player for this long after loading it: an error, not an endless wait

/** The nearest shade that is seen on their dark bar (the played part of the line) and carries their white icons: 3:1 each. */
function onDarkBar(hex: string): string {
  let shade = hex
  for (let i = 1; i <= 20 && contrast(shade, '#000000') < 3; i++) shade = mix(hex, '#ffffff', i / 20)
  for (let i = 1; i <= 20 && contrast(shade, '#ffffff') < 3; i++) shade = mix(hex, '#000000', i / 20)
  return shade
}

/** The client's brand colour on this page and theme, as their `color` parameter takes it: six hex digits. */
export function brandColor(el: Element): string | null {
  const css = getComputedStyle(el)
  const value = (css.getPropertyValue('--ui-primary-ink') || css.getPropertyValue('--brand-primary')).trim()
  return /^#[0-9a-f]{6}$/i.test(value) ? onDarkBar(value).slice(1) : null
}

/** What a refused request says: whether asking again can help (not after a 403 or 404), and after how long at least. */
function refusal(error: unknown): { final: boolean; ended: boolean; wait: number } {
  const { status, data } = (error ?? {}) as { status?: unknown; data?: { retry_after?: unknown } }
  const after = Number(data?.retry_after)
  return {
    final: typeof status === 'number' && status >= 400 && status < 500 && status !== 429,
    ended: status === 403 || status === 404,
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
  let color: string | null = null
  let expires = 0
  let stall: number | undefined
  let stalled = 0
  let zeroed = false
  let zero: number | undefined
  let resuming = false // loaded with a position (`t`) that the player has not reached yet
  let tries = 0
  let life: number | undefined
  let spare: VStreamTicket | null = null // the newest address, for the next time the player has to be loaded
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

  let spareEnds = 0

  async function ask(): Promise<Asked> {
    const ticket = await fetchTicket()
    return { ticket, ends: endOf(ticket) }
  }

  /** A ticket that is still good for opening a player, or a new one. */
  async function getTicket(): Promise<Asked> {
    const kept = spare
    spare = null
    return kept && spareEnds - Date.now() > MIN_RENEW_MS ? { ticket: kept, ends: spareEnds } : ask()
  }

  function renewLater(ends: number) {
    expires = ends
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void renew(), Math.max(MIN_RENEW_MS, (ends - Date.now()) * RENEW_AT))
  }

  async function renew() {
    if (loading || destroyed) return
    try {
      const { ticket, ends } = await ask()
      if (destroyed) return
      if (ticket.status !== 'READY' || !ticket.embed_url) { retryQuietly(); return }
      spare = ticket
      spareEnds = ends
      renewLater(ends)
    } catch (error) {
      if (destroyed) return
      const { ended, wait } = refusal(error)
      if (ended) stop()
      else retryQuietly(wait)
    }
  }

  /** The access ended: no player, whether the server said so to a renewal or to a new load. */
  function stop() {
    for (const t of [timer, silent, stall, zero, life]) window.clearTimeout(t)
    playing = wanted = false
    spare = null
    frame?.remove()
    frame = null
    emit({ playing: false, error: 'playback' })
  }

  /** `quiet`: the player on the page still works (a theme change, a stall). A failure is then never shown over it: it is asked
   *  for again, and a player that fails is loaded again (`onMessage`). */
  async function load(quiet = false) {
    if (loading || destroyed) return
    loading = true
    window.clearTimeout(timer)
    try {
      const { ticket, ends } = await getTicket()
      if (destroyed) return
      if (quiet && (ticket.status !== 'READY' || !ticket.embed_url)) { retryQuietly(); return }
      if (ticket.status !== 'READY' || !ticket.embed_url) {
        emit({ error: ticket.status === 'UPLOADING' || ticket.status === 'PROCESSING' ? 'preparing' : 'playback' })
        if (frame) retryQuietly() // it may still play on: the access is checked further
        return
      }
      tries = 0
      const url = new URL(ticket.embed_url)
      color = brandColor(host)
      if (color) url.searchParams.set('color', color) // never their purple
      if (current > 1) url.searchParams.set('t', String(Math.floor(current)))
      origin = url.origin
      if (!frame) {
        frame = document.createElement('iframe')
        frame.title = title
        frame.referrerPolicy = 'strict-origin-when-cross-origin'
        frame.style.border = '0'
        host.appendChild(frame)
      }
      // no picture-in-picture: its window shows the bare video, without the watermark drawn over it. Not confirmed: ours
      // is drawn over the frame, and the frame alone in full screen would leave it behind.
      frame.allow = `autoplay; encrypted-media; picture-in-picture 'none'${ticket.watermarked ? '; fullscreen' : ''}`
      if (!ticket.watermarked && document.fullscreenElement === frame) void document.exitFullscreen().catch(() => {})
      emit({ watermarked: ticket.watermarked === true })
      resuming = current > 1
      window.clearTimeout(zero)
      zeroed = current > 0
      frame.src = url.toString()
      window.clearTimeout(silent)
      silent = window.setTimeout(() => emit({ error: 'playback' }), SILENT_MS)
      window.clearTimeout(life)
      life = window.setTimeout(() => void load(true), PLAYER_LIFE_MS)
      renewLater(ends)
    } catch (error) {
      if (destroyed) return
      const { final, ended, wait } = refusal(error)
      if (ended) stop()
      else if (quiet) retryQuietly(wait)
      else if (!final && tries < BACKOFF_MS.length && wait <= MAX_WAIT_MS) {
        timer = window.setTimeout(() => void load(), Math.max(BACKOFF_MS[tries], wait))
        tries += 1
      } else {
        tries = 0
        emit({ error: 'playback' })
        if (frame) retryQuietly(wait)
      }
    } finally {
      loading = false
    }
  }

  function retryQuietly(wait = 0) {
    const after = Math.max(RETRY_MS, wait)
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void renew(), Date.now() + after < expires ? after : Math.max(LATE_RETRY_MS, wait))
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
    // (a seek to the very start is told by `seeked`, so that one counts)
    const moved = time !== undefined && !(d.event === 'ready' && time < current) && !(resuming && time < 1 && d.event !== 'seeked')
    if (moved) resuming = false
    if (moved) {
      if (playing && d.event === 'timeupdate' && time > current) { stalled = 0; watch() }
      current = time
    }
    const patch: Partial<EngineState> = { ready: true, error: null }
    if (moved) patch.current = time
    if (duration) patch.duration = duration
    if (typeof d.muted === 'boolean') patch.muted = d.muted
    // Until something moves, their bar shows the length where the time belongs. A seek to 0 puts that right, but only
    // once they have finished loading (they write the length again until then, and do not say when): after a quiet moment,
    // and twice more while nothing moved.
    if (duration && !zeroed && !playing) {
      window.clearTimeout(zero)
      const toZero = (left: number) => {
        zeroed = true
        if (playing || wanted || current !== 0) return
        send('seek', 0)
        if (left) zero = window.setTimeout(() => toZero(left - 1), 3 * SETTLED_MS)
      }
      zero = window.setTimeout(() => toZero(2), SETTLED_MS)
    }
    if (d.event === 'ready') { if (playing || wanted) send('play') }
    else if (d.event === 'play') { wanted = false; patch.playing = playing = true; watch() }
    else if (d.event === 'pause' || d.event === 'ended') { patch.playing = playing = false; stalled = 0; window.clearTimeout(stall) }
    else if (d.event === 'timeupdate' && playing) retried = false
    emit(patch)
    if (d.event === 'pause') recolor()
  }

  // The theme changed: their player takes its colour from the address only, so it is loaded again at the same second,
  // but never while it plays (then at the next pause).
  const recolor = () => { if (frame && !playing && brandColor(host) !== color) void load(true) }
  const theme = new MutationObserver(recolor)
  theme.observe(document.documentElement, { attributes: true })
  window.addEventListener('message', onMessage)
  void load()

  return {
    play: () => { wanted = true; send('play'); stalled = 0; watch() },
    pause: () => { wanted = false; window.clearTimeout(stall); send('pause') },
    seek: (s) => { current = Math.max(0, s); send('seek', current); emit({ current }) },
    // it takes play, pause and seek only: sound, speed and quality are set in its own controls
    setVolume: () => {},
    setMuted: () => {},
    setRate: () => {},
    setLevel: () => {},
    destroy: () => { destroyed = true; theme.disconnect(); window.clearTimeout(timer); window.clearTimeout(silent); window.clearTimeout(stall); window.clearTimeout(zero); window.clearTimeout(life); window.removeEventListener('message', onMessage); frame?.remove() },
  }
}
