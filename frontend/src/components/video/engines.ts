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
}

type Emit = (patch: Partial<EngineState>) => void

// ── <video>: encrypted HLS (hls.js / native) or a plain MP4 ─────────────────
export function html5Engine(video: HTMLVideoElement, src: { hls?: string | null; url?: string | null }, emit: Emit): Engine {
  let hls: Hls | null = null
  const on = (ev: string, fn: () => void) => video.addEventListener(ev, fn)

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
  on('error', () => emit({ error: 'playback' }))

  if (src.hls && Hls.isSupported()) {
    hls = new Hls({ enableWorker: true, capLevelToPlayerSize: false, startLevel: -1 })
    hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
      emit({
        levels: data.levels.map((l, i) => ({ index: i, height: l.height })).sort((a, b) => b.height - a.height),
        level: -1,
      })
    })
    hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
      emit({ autoHeight: hls?.levels[data.level]?.height ?? null })
    })
    let mediaRecoveries = 0
    hls.on(Hls.Events.ERROR, (_e, data) => {
      if (!data.fatal) return
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls?.startLoad()
      else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries++ < 2) hls?.recoverMediaError()
      else emit({ error: 'playback' })
    })
    hls.loadSource(src.hls)
    hls.attachMedia(video)
  } else if (src.hls && video.canPlayType('application/vnd.apple.mpegurl')) {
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
    destroy: () => { hls?.destroy(); video.removeAttribute('src'); video.load() },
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
  }).catch(() => emit({ error: 'playback' }))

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
