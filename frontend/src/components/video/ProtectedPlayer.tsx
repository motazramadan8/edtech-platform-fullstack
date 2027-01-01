import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useVideoTracking } from './useVideoTracking'
import { useWatchProgress } from './watchProgress'
import { useTranslation } from 'react-i18next'
import {
  Check, Loader2, Maximize, Maximize2, Minimize, Minimize2, Pause, Play, RotateCcw, RotateCw, Settings, ShieldAlert, Volume2, VolumeX,
} from 'lucide-react'
import { MovingWatermark } from './Watermark'
import {
  INITIAL_STATE, html5Engine, vimeoEngine, youtubeEngine, type Engine, type EngineState,
} from './engines'
import type { LectureVideo } from '@/types/api'
import { PlaybackRenewalContext, VStreamTicketContext, createSourceRenewal } from './sourceRenewal'
import { useVstreamBar } from './useVstreamBar'
import { vstreamEngine } from './vstreamEngine'
import { externalSource, isHlsUrl } from './externalHls'

const SPEEDS = [0.75, 1, 1.25, 1.5, 2]

function fmt(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const s = Math.floor(seconds % 60)
  const m = Math.floor((seconds / 60) % 60)
  const h = Math.floor(seconds / 3600)
  const mm = h ? String(m).padStart(2, '0') : String(m)
  return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`
}

type Kind = 'html5' | 'youtube' | 'vimeo' | 'vstream'

/** Chapter starts and in-video questions drawn on the progress bar. */
export interface PlayerMarker { at: number; kind: 'chapter' | 'question'; done?: boolean; label?: string }
export interface PlayerControl { seek(to: number): void; play(): void; pause(): void }
/**
 * Optional interactive layer (lecture chapters / in-video questions). Without it the player is exactly the plain
 * player: every seek goes straight to the engine, no markers, no overlay.
 */
export interface PlayerInteractive {
  markers?: PlayerMarker[]
  /** Where a seek from `from` to `to` may land (lib/interactive/machine.ts clampSeek). */
  guard?: (from: number, to: number) => number
  /** Every time update, with a control that bypasses `guard` (to send playback back to a question). */
  onTime?: (current: number, control: PlayerControl) => void
  /** A question on screen: playback is held paused and the player controls are hidden until it is null. */
  overlay?: ReactNode
  /** Receives a control that bypasses `guard` (chapter jumps are clamped by the caller), once per mount. */
  onControl?: (control: PlayerControl) => void
}

function engineKind(video: LectureVideo): Kind | null {
  if (video.source === 'VSTREAM') return 'vstream'
  if (video.source === 'UPLOAD') return video.hls || video.url ? 'html5' : null
  if (video.source === 'EXTERNAL') {
    if (video.provider === 'YOUTUBE' && video.external_id) return 'youtube'
    if (video.provider === 'VIMEO' && video.external_id) return 'vimeo'
    return video.url ? 'html5' : null
  }
  return null
}

/**
 * Lecture video player with download deterrents:
 * - encrypted HLS for uploads (no file URL ever reaches the page once the stream is ready);
 * - no native controls / download menu / picture-in-picture / right-click;
 * - YouTube (and an existing Vimeo lecture: Vimeo is no longer a source staff can add) run behind our own controls
 *   with their links and fullscreen disabled; a Vimeo lecture the site's CSP no longer allows says so ('retired');
 * - the student's phone number moves across the picture, including in fullscreen
 *   (we fullscreen the wrapper, never the bare <video>/<iframe>);
 * - removing the watermark pauses playback.
 * Quality: Auto + every available rendition (360p–1080p) for uploads, Vimeo when allowed.
 *
 * `raisedWatermark` (ui_v2 lecture page only, docs/design/redesign.md §4.1): the watermark stays this wrapper's
 * child, with its z-index raised above the controls bar and the error overlay; the wrapper isolates its own
 * stacking so the raised layer never rises over the page around the player. Without it, nothing changes.
 */
export function ProtectedPlayer({ video: latest, ...props }: ProtectedPlayerProps) {
  const renews = useContext(PlaybackRenewalContext) !== null
  // Asking for the lecture again (a language switch) brings a new address of the same upload: the running one stays, and
  // the renewal replaces it in time. Another version is another video (the teacher replaced it): that one is loaded.
  const [held, setHeld] = useState(latest)
  const same = renews && latest.source === 'UPLOAD' && held.source === 'UPLOAD'
    && !latest.hls === !held.hls && !latest.url === !held.url
    && (!latest.version || !held.version || latest.version === held.version) // a server before v1.4.3 sends none
  if (!same && held !== latest) setHeld(latest)
  const video = same ? held : latest
  // Another video gets another player: a <video> that is given a new source reports no pause, so a player that was
  // playing would show it for good and take no click.
  return <Player key={[video.source, video.external_id, video.hls, video.url].join('|')} video={video} {...props} />
}

interface ProtectedPlayerProps {
  video: LectureVideo
  watermark: string
  interactive?: PlayerInteractive
  raisedWatermark?: boolean
}

function Player({ video, watermark, interactive, raisedWatermark = false }: ProtectedPlayerProps) {
  const { t } = useTranslation()
  // read when the frame is made, and set again below: a language switch must never start a player anew
  const frameTitle = t('player.frameTitle')
  const frameTitleRef = useRef(frameTitle)
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const [state, setState] = useState<EngineState>(INITIAL_STATE)
  const [menu, setMenu] = useState<null | 'main' | 'quality' | 'speed'>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [pseudoFull, setPseudoFull] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [tampered, setTampered] = useState(false)
  const hideTimer = useRef<number | undefined>(undefined)
  // signed upload URLs expire after an hour: renewed in place when the page provides PlaybackRenewal (SEC-7)
  const fetchFresh = useContext(PlaybackRenewalContext)
  const kind = engineKind(video)
  const fetchTicket = useContext(VStreamTicketContext)
  // an external HLS playlist (a provider's stream) plays through hls.js. Renewal is wired for the day the server
  // signs external URLs (a provider integration); today get_video returns the stored URL, so the first renewal gets
  // the same URL back and renewal stops (one /playback/ call, nothing reloaded).
  const externalHls = kind === 'html5' && video.source === 'EXTERNAL' && isHlsUrl(video.url)
  const renewable = (video.source === 'UPLOAD' || externalHls) && fetchFresh !== null

  const emit = useCallback((patch: Partial<EngineState>) => setState((s) => ({ ...s, ...patch })), [])
  const currentEngine = useCallback(() => engineRef.current, [])
  // watch progress and resume, only where the page provides them (watchProgress.ts)
  const resumingRef = useWatchProgress(state, currentEngine, interactive?.guard)
  useVideoTracking(state, resumingRef) // play / pause / seek / complete → behaviour tracker, for every engine

  // (state starts fresh per video: ProtectedPlayer keys this component by what it plays, the page keys that by lecture)
  useEffect(() => {
    let engine: Engine | null = null
    let stopRenewal = () => {}
    if (kind === 'html5' && videoRef.current && renewable && fetchFresh && externalHls) {
      // An external stream whose renewal brings back the same URL is not signed by the server: stop renewing (a
      // refused request then retries as for any stream) instead of reloading the same playlist every 50 minutes.
      let current = video.url
      const renewal = createSourceRenewal({
        fetchSource: fetchFresh,
        apply: (src) => {
          if (!src.hls || src.hls === current) { renewal.stop(); return false }
          const swapped = engine?.swapSource?.(src) ?? false
          if (swapped) current = src.hls
          return swapped
        },
      })
      engine = html5Engine(videoRef.current, externalSource(video.url), emit,
        { onExpired: () => renewal.onFailure(), onRecovered: () => renewal.recovered() })
      renewal.start()
      stopRenewal = () => renewal.stop()
    } else if (kind === 'html5' && videoRef.current && renewable && fetchFresh) {
      const renewal = createSourceRenewal({ fetchSource: fetchFresh, apply: (src) => engine?.swapSource?.(src) ?? false })
      engine = html5Engine(videoRef.current, { hls: video.hls, url: video.url }, emit,
        { onExpired: () => renewal.onFailure(), onRecovered: () => renewal.recovered() })
      renewal.start()
      stopRenewal = () => renewal.stop()
    } else if (kind === 'html5' && videoRef.current) {
      engine = html5Engine(videoRef.current,
        video.source === 'EXTERNAL' ? externalSource(video.url) : { hls: video.hls, url: video.url }, emit)
    } else if (kind === 'youtube' && hostRef.current) {
      engine = youtubeEngine(hostRef.current, video.external_id, emit)
    } else if (kind === 'vimeo' && hostRef.current) {
      engine = vimeoEngine(hostRef.current, video.external_id, emit)
    } else if (kind === 'vstream' && hostRef.current && fetchTicket) {
      engine = vstreamEngine(hostRef.current, fetchTicket, emit, frameTitleRef.current)
    }
    engineRef.current = engine
    return () => { stopRenewal(); engine?.destroy(); engineRef.current = null }
  }, [kind, video.source, video.hls, video.url, video.external_id, emit, renewable, externalHls, fetchFresh, fetchTicket])
  useEffect(() => {
    frameTitleRef.current = frameTitle
    const frame = kind === 'vstream' ? hostRef.current?.querySelector('iframe') : null
    if (frame) frame.title = frameTitle
  }, [kind, frameTitle])

  // fullscreen bookkeeping (the wrapper is fullscreened so the watermark stays on top)
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const engine = () => engineRef.current
  const blocked = interactive?.overlay != null
  // VStream lectures: only its own controls, never two bars; full screen is ours (this whole box). Its frame then has the clicks and the keys; the rules of
  // the in-video questions still hold (playback past an open question is sent back, `onTime`).
  const ownControls = kind === 'vstream'
  const isFull = fullscreen || pseudoFull
  /** a question or a message lies over their bar */
  const barCovered = blocked || tampered || !!state.error
  /** the way out of full screen is always seen: also when their bar is covered, or not there yet */
  const showExit = isFull && (barCovered || !state.ready)
  const bar = useVstreamBar(ownControls && state.playing && !barCovered)
  const togglePlay = () => (blocked ? undefined : state.playing ? engine()?.pause() : engine()?.play())
  const seekTo = (to: number) => engine()?.seek(interactive?.guard ? interactive.guard(state.current, to) : to)
  const seekBy = (d: number) => seekTo(state.current + d)

  // interactive layer only: report time updates, expose an unguarded control, hold playback while a question is up
  const onTime = interactive?.onTime
  const onControl = interactive?.onControl
  const current = state.current
  const control = useCallback((): PlayerControl => ({
    seek: (to) => engineRef.current?.seek(to), play: () => engineRef.current?.play(), pause: () => engineRef.current?.pause(),
  }), [])
  useEffect(() => { onControl?.(control()) }, [onControl, control])
  useEffect(() => { onTime?.(current, control()) }, [onTime, current, control])
  useEffect(() => {
    if (blocked && state.playing) engineRef.current?.pause()
  }, [blocked, state.playing])

  const fillsPage = ownControls && pseudoFull
  useEffect(() => { // the page behind does not scroll under the finger
    if (!fillsPage) return
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = before }
  }, [fillsPage])

  async function toggleFullscreen() {
    const el = containerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null
    if (!el) return
    if (document.fullscreenElement) { await document.exitFullscreen(); return }
    if (pseudoFull) { setPseudoFull(false); return }
    if (el.requestFullscreen) await el.requestFullscreen().catch(() => setPseudoFull(true))
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen()
    else setPseudoFull(true) // iPhone: element fullscreen unsupported → fill the viewport instead
  }

  function poke() {
    setControlsVisible(true)
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setControlsVisible(false), 2800)
  }

  function onKey(e: React.KeyboardEvent) {
    if (pseudoFull && ownControls && e.key === 'Escape') { setPseudoFull(false); return }
    if (blocked || ownControls) return // keys belong to the question form
    const k = e.key.toLowerCase()
    if (k === ' ' || k === 'k') { e.preventDefault(); togglePlay() }
    else if (k === 'arrowright') { e.preventDefault(); seekBy(5) }
    else if (k === 'arrowleft') { e.preventDefault(); seekBy(-5) }
    else if (k === 'f') toggleFullscreen()
    else if (k === 'm') engine()?.setMuted(!state.muted)
    else return
    poke()
  }

  function onTamper() {
    if (tampered) return
    setTampered(true)
    engine()?.pause()
  }

  if (!kind) {
    return (
      <div className="w-full aspect-video rounded-2xl bg-gradient-to-br from-atlantic/20 to-chosen-blue/20 border border-border flex items-center justify-center text-sm text-muted-foreground">
        {t('player.noVideo')}
      </div>
    )
  }

  const levelLabel = (h: number) => `${h}p`
  const qualityLabel = state.level === -1
    ? (state.autoHeight ? t('player.autoWith', { quality: levelLabel(state.autoHeight) }) : t('player.auto'))
    : levelLabel(state.levels.find((l) => l.index === state.level)?.height ?? 0)
  const showControls = !blocked && (controlsVisible || !state.playing || menu !== null)
  const pct = state.duration ? (state.current / state.duration) * 100 : 0
  const bufPct = state.duration ? Math.min(100, (state.buffered / state.duration) * 100) : 0

  return (
    <div
      ref={containerRef}
      dir="ltr"
      tabIndex={0}
      onKeyDown={onKey}
      onMouseMove={poke}
      {...(ownControls ? bar.box : {})}
      onTouchStart={poke}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className={`group w-full overflow-hidden bg-black shadow-lg outline-none select-none focus-visible:ring-2 focus-visible:ring-gold ${
        // exactly one position utility: `relative` would otherwise beat `fixed` in the generated CSS
        pseudoFull ? 'fixed left-0 top-0 z-[100] h-[100dvh] w-screen rounded-none' : fullscreen ? 'relative' : 'relative aspect-video rounded-2xl'
      } ${fullscreen || pseudoFull ? 'flex items-center' : ''}${raisedWatermark ? ' isolate' : ''}`}
    >
      {kind === 'html5' ? (
        <video
          ref={videoRef}
          className="h-full w-full bg-black"
          playsInline
          preload="metadata"
          disablePictureInPicture
          disableRemotePlayback
          controls={false}
          controlsList="nodownload noremoteplayback noplaybackrate"
          onClick={togglePlay}
          onContextMenu={(e) => e.preventDefault()}
        />
      ) : (
        <div ref={hostRef} className="absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full [&_iframe]:h-full [&_iframe]:w-full" />
      )}

      {/* click shield over embeds (no access to YouTube/Vimeo UI) and play/pause on click */}
      {kind !== 'html5' && !ownControls && <button type="button" aria-label={state.playing ? t('player.pause') : t('player.play')} className="absolute inset-0 z-10 cursor-pointer" onClick={togglePlay} />}

      {/* a VStream lecture carries VStream's own watermark (name, phone, date from the signed token) once
          its answer confirmed the text; until then, and whenever it does not, ours is drawn */}
      {kind === 'vstream' && state.watermarked ? null : raisedWatermark
        ? <MovingWatermark raised text={watermark} onTamper={onTamper} />
        : <MovingWatermark text={watermark} onTamper={onTamper} />}

      {/* One bar, VStream's own: play, time and volume on its left; the settings and full screen on its right. Their full
          screen stays off in the library, so nothing in their frame can open it (on an iPhone it would be Apple's
          player, without a watermark). Ours sits in their bar (places measured, docs/VSTREAM_VIDEO.md):
          - up to 860 px their CSS shows a full-screen button that does nothing: ours lies over it without a picture, so
            what is seen comes and goes with their bar by itself;
          - wider, ours takes the place of their "fill the screen" button, which has no setting, beside the settings, and
            `useVstreamBar` shows and hides it with their bar. From 621 to 860 px a blurred spot covers that button. */}
      {ownControls && !barCovered && (
        <div className="@container pointer-events-none absolute inset-0 z-[5]">
          {bar.watch && <div data-testid="bar-watch" className="pointer-events-auto absolute inset-0 hidden @min-[621px]:block" {...bar.watch} onClick={togglePlay} />}
          {bar.edge && <div data-testid="bar-edge" className="pointer-events-auto absolute inset-0 hidden @min-[621px]:block" {...bar.edge} onClick={togglePlay} />}
          <div data-testid="fill-cover" {...bar.cover} className={`pointer-events-auto absolute bottom-3 right-[68px] hidden h-[34px] w-[34px] backdrop-blur-md backdrop-brightness-95 transition-opacity duration-300 [mask-image:radial-gradient(closest-side,#000_75%,transparent)] @min-[621px]:block @min-[861px]:hidden ${bar.shown ? '' : 'opacity-0'}`} />
        </div>
      )}
      {ownControls && (isFull || !barCovered) && (
        <div className="@container pointer-events-none absolute inset-0 z-[45]">
          <button
            type="button"
            {...bar.button}
            onClick={() => void toggleFullscreen()}
            aria-label={isFull ? t('player.exitFullscreen') : t('player.fullscreen')}
            title={isFull ? t('player.exitFullscreen') : t('player.fullscreen')}
            className={`group/full pointer-events-auto absolute grid h-11 cursor-pointer place-items-center text-white focus-visible:outline-2 focus-visible:outline-white ${
              showExit ? 'right-2 top-2 w-11 rounded-full bg-black/85 hover:bg-black' : 'bottom-[3px] right-2 w-6 before:absolute before:-right-2 before:inset-y-0 before:left-0 @min-[381px]:bottom-[7px] @min-[381px]:right-3 @min-[381px]:w-7 @min-[381px]:before:-right-3 @min-[861px]:right-10 @min-[861px]:before:right-0 @min-[1280px]:bottom-2.5 @min-[1280px]:right-[46px] @min-[1280px]:w-8'}`}
          >
            {showExit
              ? <Minimize className="h-5 w-5" />
              : <>
                  {/* hides their button; without an edge, so that ours stands on the bar as the settings do */}
                  <span aria-hidden="true" className={`pointer-events-none absolute -inset-x-[3px] top-[5px] hidden h-[34px] backdrop-blur-md backdrop-brightness-95 transition-opacity duration-300 [mask-image:radial-gradient(closest-side,#000_55%,transparent)] @min-[861px]:block ${bar.shown ? '' : 'opacity-0'}`} />
                  <span data-testid="full-icon" className={`relative grid h-6 w-6 place-items-center rounded transition-opacity duration-300 group-focus-visible/full:bg-[var(--ui-primary-ink,var(--brand-primary))] group-focus-visible/full:opacity-100 @min-[381px]:h-7 @min-[381px]:w-7 @min-[1280px]:h-8 @min-[1280px]:w-8 ${bar.hovered ? 'bg-[var(--ui-primary-ink,var(--brand-primary))] opacity-100' : bar.shown ? 'opacity-0 @min-[861px]:opacity-100' : 'opacity-0'}`}>
                    {isFull ? <Minimize2 className="h-4 w-4" strokeWidth={2.75} /> : <Maximize2 className="h-4 w-4" strokeWidth={2.75} />}
                  </span>
                </>}
          </button>
        </div>
      )}

      {blocked && (
        <div className="absolute inset-0 z-[25] flex items-center justify-center overflow-y-auto bg-black/70 p-3 backdrop-blur-[2px] sm:p-6">
          {interactive?.overlay}
        </div>
      )}

      {!state.ready && !state.error && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <Loader2 className="h-10 w-10 animate-spin text-white/70" />
        </div>
      )}

      {(state.error || tampered) && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-black/80 p-6 text-center text-sm text-white">
          <ShieldAlert className="h-8 w-8 text-gold" />
          <p>{tampered ? t('player.tampered') : state.error === 'retired' ? t('player.sourceRetired') : state.error === 'preparing' ? t('player.preparing') : t('player.error')}</p>
          {(tampered || state.error !== 'retired') && (
            <button type="button" className="rounded-lg bg-white/10 px-3 py-1.5 hover:bg-white/20 cursor-pointer" onClick={() => window.location.reload()}>
              {t('player.reload')}
            </button>
          )}
        </div>
      )}

      {!ownControls && !state.playing && state.ready && !tampered && !state.error && !blocked && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label={t('player.play')}
          className="absolute left-1/2 top-1/2 z-20 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-gold/90 text-chosen-blue shadow-xl hover:bg-gold cursor-pointer"
        >
          <Play className="h-7 w-7 translate-x-0.5" fill="currentColor" />
        </button>
      )}

      {/* control bar */}
      {!ownControls && <div
        className={`absolute inset-x-0 bottom-0 z-40 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-3 pb-2 pt-8 text-white transition-opacity duration-300 ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="relative mb-2 h-1.5 w-full rounded-full bg-white/20">
          <div className="absolute inset-y-0 left-0 rounded-full bg-white/35" style={{ width: `${bufPct}%` }} />
          <div className="absolute inset-y-0 left-0 rounded-full bg-gold" style={{ width: `${pct}%` }} />
          {state.duration > 0 && interactive?.markers?.map((m) => (
            <span
              key={`${m.kind}-${m.at}`}
              title={m.label}
              data-marker={m.kind}
              className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 ${
                m.kind === 'question'
                  ? `h-3 w-3 rotate-45 rounded-[3px] ring-2 ring-black/60 ${m.done ? 'bg-white/70' : 'bg-gold'}`
                  : 'h-2.5 w-[3px] rounded-full bg-white/90'
              }`}
              style={{ left: `${Math.min(100, (m.at / state.duration) * 100)}%` }}
            />
          ))}
          <input
            type="range"
            min={0}
            max={state.duration || 0}
            step={0.1}
            value={Math.min(state.current, state.duration || 0)}
            onChange={(e) => seekTo(Number(e.target.value))}
            aria-label={t('player.seek')}
            className="absolute -inset-y-1.5 inset-x-0 h-4 w-full cursor-pointer opacity-0"
          />
        </div>

        <div className="flex items-center gap-1.5 text-sm">
          <button type="button" onClick={togglePlay} aria-label={state.playing ? t('player.pause') : t('player.play')} className="rounded p-1.5 hover:bg-white/15 cursor-pointer">
            {state.playing ? <Pause className="h-5 w-5" fill="currentColor" /> : <Play className="h-5 w-5" fill="currentColor" />}
          </button>
          <button type="button" onClick={() => seekBy(-10)} aria-label={t('player.back10')} className="rounded p-1.5 hover:bg-white/15 cursor-pointer">
            <RotateCcw className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => seekBy(10)} aria-label={t('player.forward10')} className="rounded p-1.5 hover:bg-white/15 cursor-pointer">
            <RotateCw className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => engine()?.setMuted(!state.muted)} aria-label={state.muted ? t('player.unmute') : t('player.mute')} className="rounded p-1.5 hover:bg-white/15 cursor-pointer">
            {state.muted || state.volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={state.muted ? 0 : state.volume}
            onChange={(e) => engine()?.setVolume(Number(e.target.value))}
            aria-label={t('player.volume')}
            className="hidden w-20 accent-gold sm:block cursor-pointer"
          />
          <span className="ms-1 tabular-nums text-xs text-white/85">{fmt(state.current)} / {fmt(state.duration)}</span>

          <div className="relative ms-auto">
            <button
              type="button"
              onClick={() => setMenu(menu ? null : 'main')}
              aria-label={t('player.settings')}
              aria-expanded={menu !== null}
              className="flex items-center gap-1 rounded p-1.5 hover:bg-white/15 cursor-pointer"
            >
              <Settings className="h-4 w-4" />
              <span className="hidden text-xs sm:inline">{qualityLabel}</span>
            </button>
            {menu && (
              <div className="absolute bottom-full right-0 mb-2 min-w-48 overflow-hidden rounded-xl border border-white/10 bg-black/90 py-1 text-sm shadow-2xl backdrop-blur">
                {menu === 'main' && (
                  <>
                    <MenuRow label={t('player.quality')} value={qualityLabel} onClick={() => setMenu('quality')} />
                    <MenuRow label={t('player.speed')} value={state.rate === 1 ? t('player.normal') : `${state.rate}×`} onClick={() => setMenu('speed')} />
                  </>
                )}
                {menu === 'quality' && (
                  <>
                    <MenuOption active={state.level === -1} onClick={() => { engine()?.setLevel(-1); setMenu(null) }}>
                      {t('player.auto')}
                    </MenuOption>
                    {state.levels.map((l) => (
                      <MenuOption key={l.index} active={state.level === l.index} onClick={() => { engine()?.setLevel(l.index); setMenu(null) }}>
                        {levelLabel(l.height)}{l.height >= 720 ? <span className="ms-1 text-[10px] text-gold">HD</span> : null}
                      </MenuOption>
                    ))}
                    {state.levels.length === 0 && (
                      <p className="px-3 py-2 text-xs text-white/60">
                        {video.stream_status === 'PROCESSING' || video.stream_status === 'PENDING'
                          ? t('player.qualityPreparing')
                          : t('player.qualityAutomatic')}
                      </p>
                    )}
                  </>
                )}
                {menu === 'speed' && SPEEDS.map((r) => (
                  <MenuOption key={r} active={state.rate === r} onClick={() => { engine()?.setRate(r); setMenu(null) }}>
                    {r === 1 ? t('player.normal') : `${r}×`}
                  </MenuOption>
                ))}
              </div>
            )}
          </div>

          <button type="button" onClick={toggleFullscreen} aria-label={fullscreen || pseudoFull ? t('player.exitFullscreen') : t('player.fullscreen')} className="rounded p-1.5 hover:bg-white/15 cursor-pointer">
            {fullscreen || pseudoFull ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>
        </div>
      </div>}
    </div>
  )
}

function MenuRow({ label, value, onClick }: { label: string; value: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center justify-between gap-6 px-3 py-2 text-left hover:bg-white/10 cursor-pointer">
      <span>{label}</span>
      <span className="text-xs text-white/60">{value} ›</span>
    </button>
  )
}

function MenuOption({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-white/10 cursor-pointer">
      <Check className={`h-3.5 w-3.5 ${active ? 'text-gold' : 'invisible'}`} />
      <span>{children}</span>
    </button>
  )
}
