/**
 * Playback engines behind the protected player. Each one drives a different media
 * backend (encrypted HLS / MP4 in a <video>, YouTube IFrame API, Vimeo Player API)
 * and reports to the player through the same small interface.
 */
import Hls from 'hls.js'

export interface QualityLevel {
  /** engine-specific index; -1 = automatic */
  index: number
  height: number
}

export interface EngineState {
  playing: boolean
  current: number
  duration: number
  buffered: number
  volume: number
  muted: boolean
  rate: number
  levels: QualityLevel[]
  /** selected level index (-1 = auto) */
  level: number
  /** height actually playing while on auto (for the "Auto (720p)" label) */
  autoHeight: number | null
  error: string | null
  ready: boolean
  /** the engine's own player draws this viewer's watermark (VStream, confirmed by its answer): ours is then not drawn */
  watermarked?: boolean
}

export const INITIAL_STATE: EngineState = {
  playing: false, current: 0, duration: 0, buffered: 0, volume: 1, muted: false, rate: 1,
  levels: [], level: -1, autoHeight: null, error: null, ready: false,
}

export interface Engine {
  play(): void
  pause(): void
  seek(seconds: number): void
  setVolume(v: number): void
  setMuted(m: boolean): void
  setRate(r: number): void
  setLevel(index: number): void
  destroy(): void
  /**
   * <video> engine only: play renewed signed URLs in the same element, keeping position, play state, speed and a
   * chosen quality. False when the source cannot be played here (nothing changed).
   */
  swapSource?(src: { hls?: string | null; url?: string | null }): boolean
}

type Emit = (patch: Partial<EngineState>) => void

/**
 * Signed-URL renewal hooks (components/video/sourceRenewal.ts). Without them the engine behaves exactly as before.
 * `onExpired`: a media request failed (a fatal hls.js network error, or an error of the <video> element); resolve
 * true when a fresh source was swapped in, so the error is not shown. `onRecovered`: the swapped source plays.
 */
export interface Html5Renewal { onExpired(): Promise<boolean>; onRecovered(): void }

const EXPIRED_STATUS = new Set([401, 403, 404, 410])
// events a source swap produces on its own (new MediaSource, seek back to the position): not reported to the player
const SWAP_SILENT = new Set(['play', 'pause', 'ended', 'loadedmetadata', 'durationchange', 'timeupdate', 'progress', 'ratechange'])

// ── <video>: encrypted HLS (hls.js / native) or a plain MP4 ─────────────────
export function html5Engine(
  video: HTMLVideoElement, src: { hls?: string | null; url?: string | null }, emit: Emit, renewal?: Html5Renewal,
): Engine {
  let hls: Hls | null = null
  // a source swap in progress: where to come back to
  let swap: { at: number; play: boolean; rate: number; level: number; timer: ReturnType<typeof setTimeout> } | null = null
  // the safety timer gave the events back before a slow source reached the position (see finishSwap)
  let late: number | null = null
  const on = (ev: string, fn: () => void) => video.addEventListener(ev, () => {
    if (swap && SWAP_SILENT.has(ev)) return
    if (ev === 'timeupdate' && late !== null && video.currentTime < 1) return // a slow source, not yet back in place
    fn()
  })

  on('play', () => emit({ playing: true }))
  on('pause', () => emit({ playing: false }))
  on('ended', () => emit({ playing: false }))
  on('loadedmetadata', () => emit({ duration: video.duration || 0, ready: true }))
  on('durationchange', () => emit({ duration: video.duration || 0 }))
  on('timeupdate', () => emit({ current: video.currentTime }))
  on('progress', () => {
    const b = video.buffered
    emit({ buffered: b.length ? b.end(b.length - 1) : 0 })
  })
  on('volumechange', () => emit({ volume: video.volume, muted: video.muted }))
  on('ratechange', () => emit({ rate: video.playbackRate }))
  on('error', () => {
    if (!renewal) { emit({ error: 'playback' }); return }
    expired()
  })
  function expired() {
    if (swap) { clearTimeout(swap.timer); swap = null } // the swapped source failed too
    void renewal!.onExpired().then((renewed) => { if (!renewed) emit({ error: 'playback' }) })
  }

  // swap bookkeeping (only ever active after swapSource)
  // `late`: the safety timer gave the events back before the new source reached the position (slow network); the
  // position is still restored when it arrives, and reported only then.
  const finishSwap = (settled = true) => {
    if (!swap) return
    const s = swap
    clearTimeout(s.timer)
    swap = null
    late = settled ? null : s.at
    if (hls && settled) hls.config.startPosition = -1 // back to the default, for any later reload / media recovery
    video.playbackRate = s.rate
    if (s.play && video.paused) void video.play().catch(() => emit({ playing: false }))
    emit({
      ...(settled ? { current: video.currentTime } : {}), duration: video.duration || 0, rate: video.playbackRate,
      playing: !video.paused, error: null, ...(video.readyState >= 1 ? { ready: true } : {}),
    })
  }
  const target = () => (swap ? swap.at : late)
  video.addEventListener('seeking', () => {
    // the student seeks elsewhere before a slow source came back: forget the old position
    if (late !== null && Math.abs(video.currentTime - late) >= 2) {
      late = null
      if (hls) hls.config.startPosition = -1
    }
  })
  video.addEventListener('loadedmetadata', () => {
    // native HLS / MP4: come back to the position (hls.js seeks there itself, from config.startPosition)
    const at = target()
    if (at !== null && !hls && Math.abs(video.currentTime - at) > 0.5) video.currentTime = at
    settle()
  })
  // back at the position: with a frame to play when it was playing, with the metadata when it was paused
  function settle() {
    if (late !== null && Math.abs(video.currentTime - late) < 2) {
      late = null
      if (hls) hls.config.startPosition = -1
    }
    if (swap && Math.abs(video.currentTime - swap.at) < 2 && video.readyState >= (swap.play ? 2 : 1)) finishSwap()
  }
  video.addEventListener('seeked', settle)
  video.addEventListener('canplay', settle)
  video.addEventListener('timeupdate', settle)
  video.addEventListener('playing', () => { if (!swap) renewal?.onRecovered() })

  const nativeHls = () => video.canPlayType('application/vnd.apple.mpegurl')
  function startHls(url: string) {
    const instance = new Hls({ enableWorker: true, capLevelToPlayerSize: false, startLevel: -1 })
    hls = instance
    instance.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
      if (swap && swap.level >= 0) instance.currentLevel = swap.level // keep a chosen quality across a swap
      emit({
        levels: data.levels.map((l, i) => ({ index: i, height: l.height })).sort((a, b) => b.height - a.height),
        level: swap ? swap.level : -1,
      })
    })
    instance.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
      emit({ autoHeight: instance.levels[data.level]?.height ?? null })
    })
    let mediaRecoveries = 0
    instance.on(Hls.Events.ERROR, (_e, data) => {
      if (!data.fatal) return
      if (renewal && data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        // maybe the signed grant expired (hls.js does not always pass the HTTP status on, e.g. after it gave up on
        // every level): renew once. If that fails: the usual error for a refused request, else retry as before.
        const refused = EXPIRED_STATUS.has(data.response?.code ?? 0)
        const resume = swap?.play ?? false // a swap that failed: keep its play intent for the retry below
        if (swap) { clearTimeout(swap.timer); swap = null }
        void renewal.onExpired().then((renewed) => {
          if (renewed) return
          if (refused) { emit({ error: 'playback' }); return }
          instance.startLoad()
          if (resume && video.paused) void video.play().catch(() => emit({ playing: false }))
        })
        return
      }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) instance.startLoad()
      else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries++ < 2) instance.recoverMediaError()
      else emit({ error: 'playback' })
    })
    if (swap) instance.config.startPosition = swap.at
    instance.loadSource(url)
    instance.attachMedia(video)
  }

  if (src.hls && Hls.isSupported()) {
    startHls(src.hls)
  } else if (src.hls && nativeHls()) {
    video.src = src.hls // Safari / iOS: native HLS, quality chosen automatically by the OS
  } else if (src.url) {
    video.src = src.url
  } else {
    emit({ error: 'unavailable' })
  }

  return {
    play: () => { void video.play().catch(() => emit({ playing: false })) },
    pause: () => video.pause(),
    seek: (s) => { video.currentTime = Math.max(0, Math.min(s, video.duration || s)) },
    setVolume: (v) => { video.volume = v; if (v > 0) video.muted = false },
    setMuted: (m) => { video.muted = m },
    setRate: (r) => { video.playbackRate = r },
    setLevel: (i) => { if (hls) { hls.currentLevel = i; emit({ level: i }) } },
    destroy: () => { if (swap) clearTimeout(swap.timer); swap = null; hls?.destroy(); video.removeAttribute('src'); video.load() },
    swapSource: (next) => {
      const at = swap ? swap.at : late ?? video.currentTime
      const play = swap ? swap.play : !video.paused && !video.ended
      const rate = swap ? swap.rate : video.playbackRate
      const level = swap ? swap.level : (hls && !hls.autoLevelEnabled ? hls.currentLevel : -1)
      if (swap) clearTimeout(swap.timer)
      // never stay silent: give the player its events back even if the new source never settles
      swap = { at, play, rate, level, timer: setTimeout(() => finishSwap(false), 15000) }
      if (next.hls && hls) {
        hls.config.startPosition = at
        hls.loadSource(next.hls)
      } else if (next.hls && Hls.isSupported()) {
        video.removeAttribute('src') // was the MP4 while the stream was being prepared
        startHls(next.hls)
      } else if (next.hls && nativeHls()) {
        video.src = next.hls
      } else if (next.url) {
        if (hls) { hls.destroy(); hls = null } // the stream was replaced and is being prepared again
        video.src = next.url
      } else {
        clearTimeout(swap.timer)
        swap = null
        return false
      }
      return true
    },
  }
}

// ── YouTube (IFrame API, YouTube's own controls and links hidden) ───────────
/* eslint-disable @typescript-eslint/no-explicit-any */
let ytApi: Promise<any> | null = null
function loadYouTubeApi(): Promise<any> {
  const w = window as any
  if (w.YT?.Player) return Promise.resolve(w.YT)
  if (!ytApi) {
    ytApi = new Promise((resolve) => {
      const prev = w.onYouTubeIframeAPIReady
      w.onYouTubeIframeAPIReady = () => { prev?.(); resolve(w.YT) }
      const tag = document.createElement('script')
      tag.src = 'https://www.youtube.com/iframe_api'
      document.head.appendChild(tag)
    })
  }
  return ytApi
}

export function youtubeEngine(host: HTMLElement, videoId: string, emit: Emit): Engine {
  let player: any = null
  let poll: number | undefined
  let destroyed = false
  const mount = document.createElement('div')
  host.appendChild(mount)

  const tick = () => {
    if (!player?.getCurrentTime) return
    emit({
      current: player.getCurrentTime() || 0,
      duration: player.getDuration() || 0,
      buffered: (player.getVideoLoadedFraction?.() || 0) * (player.getDuration() || 0),
    })
  }

  loadYouTubeApi().then((YT) => {
    if (destroyed) return
    player = new YT.Player(mount, {
      videoId,
      host: 'https://www.youtube-nocookie.com',
      width: '100%',
      height: '100%',
      playerVars: {
        controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1, iv_load_policy: 3,
        playsinline: 1, cc_load_policy: 0, origin: window.location.origin,
      },
      events: {
        onReady: () => {
          const iframe = player.getIframe?.() as HTMLIFrameElement | undefined
          if (iframe) {
            iframe.style.pointerEvents = 'none' // no clicks reach YouTube's title / logo / "watch on" links
            iframe.setAttribute('tabindex', '-1')
          }
          emit({ ready: true, duration: player.getDuration() || 0, volume: (player.getVolume() ?? 100) / 100 })
        },
        onStateChange: (e: { data: number }) => {
          const playing = e.data === YT.PlayerState.PLAYING
          emit({ playing })
          window.clearInterval(poll)
          if (playing) poll = window.setInterval(tick, 250)
          tick()
        },
        onError: () => emit({ error: 'playback' }),
      },
    })
  }).catch(() => emit({ error: 'playback' }))

  return {
    play: () => player?.playVideo?.(),
    pause: () => player?.pauseVideo?.(),
    seek: (s) => { player?.seekTo?.(Math.max(0, s), true); emit({ current: s }) },
    setVolume: (v) => { player?.setVolume?.(Math.round(v * 100)); if (v > 0) player?.unMute?.(); emit({ volume: v, muted: false }) },
    setMuted: (m) => { if (m) player?.mute?.(); else player?.unMute?.(); emit({ muted: m }) },
    setRate: (r) => { player?.setPlaybackRate?.(r); emit({ rate: r }) },
    setLevel: () => { /* YouTube no longer allows choosing quality from an embed */ },
    destroy: () => { destroyed = true; window.clearInterval(poll); player?.destroy?.(); mount.remove() },
  }
}

// ── Vimeo (Player API) ──────────────────────────────────────────────────────
// Vimeo is no longer a lecture video source (YouTube + upload; staff cannot add a Vimeo link). This engine only plays
// existing Vimeo lectures. Where the site's Content-Security-Policy no longer allows player.vimeo.com the API script
// fails to load: that is reported as 'retired' so the player says the video is no longer available, not "reload".
let vimeoApi: Promise<any> | null = null
function loadVimeoApi(): Promise<any> {
  const w = window as any
  if (w.Vimeo?.Player) return Promise.resolve(w.Vimeo)
  if (!vimeoApi) {
    vimeoApi = new Promise((resolve, reject) => {
      const tag = document.createElement('script')
      tag.src = 'https://player.vimeo.com/api/player.js'
      tag.onload = () => resolve(w.Vimeo)
      tag.onerror = reject
      document.head.appendChild(tag)
    })
  }
  return vimeoApi
}

export function vimeoEngine(host: HTMLElement, videoId: string, emit: Emit): Engine {
  let player: any = null
  let destroyed = false
  const mount = document.createElement('div')
  mount.style.width = '100%'
  mount.style.height = '100%'
  host.appendChild(mount)

  loadVimeoApi().then((Vimeo) => {
    if (destroyed) return
    player = new Vimeo.Player(mount, {
      id: Number(videoId), controls: false, dnt: true, title: false, byline: false, portrait: false,
      playsinline: true, responsive: true, pip: false, keyboard: false,
    })
    player.on('loaded', async () => {
      const iframe = mount.querySelector('iframe')
      if (iframe) { iframe.style.pointerEvents = 'none'; iframe.setAttribute('tabindex', '-1') }
      emit({ ready: true, duration: await player.getDuration() })
      try {
        const qualities: { id: string }[] = await player.getQualities()
        const levels = qualities
          .map((q, i) => ({ index: i, height: parseInt(q.id, 10) }))
          .filter((q) => q.height > 0)
          .sort((a, b) => b.height - a.height)
        emit({ levels })
      } catch { /* quality selection needs a Vimeo plan that supports it */ }
    })
    player.on('play', () => emit({ playing: true }))
    player.on('pause', () => emit({ playing: false }))
    player.on('ended', () => emit({ playing: false }))
    player.on('timeupdate', (d: { seconds: number; duration: number }) => emit({ current: d.seconds, duration: d.duration }))
    player.on('progress', (d: { percent: number; duration: number }) => emit({ buffered: d.percent * d.duration }))
    player.on('error', () => emit({ error: 'playback' }))
  }).catch(() => { vimeoApi = null; emit({ error: 'retired' }) })

  let qualityIds: string[] = []
  return {
    play: () => { void player?.play?.().catch(() => undefined) },
    pause: () => { void player?.pause?.() },
    seek: (s) => { void player?.setCurrentTime?.(Math.max(0, s)); emit({ current: s }) },
    setVolume: (v) => { void player?.setVolume?.(v); emit({ volume: v, muted: false }) },
    setMuted: (m) => { void player?.setMuted?.(m); emit({ muted: m }) },
    setRate: (r) => { void player?.setPlaybackRate?.(r).catch(() => undefined); emit({ rate: r }) },
    setLevel: (i) => {
      void (async () => {
        if (!qualityIds.length) qualityIds = ((await player?.getQualities?.()) ?? []).map((q: { id: string }) => q.id)
        await player?.setQuality?.(i < 0 ? 'auto' : qualityIds[i]).catch(() => undefined)
        emit({ level: i })
      })()
    },
    destroy: () => { destroyed = true; void player?.destroy?.(); mount.remove() },
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
