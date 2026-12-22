import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Microphone recording for the Speaking answer. MediaRecorder + getUserMedia only: no canvas, no WebGL. The audio
 * stays in this browser until the student presses "Send for review" (then it goes to the LMS upload endpoint and
 * nowhere else). Everything is released on stop and on unmount: the stream's tracks, the level meter's
 * AudioContext, the timer and the object URL.
 */
export type RecorderState = 'unsupported' | 'idle' | 'recording' | 'recorded' | 'denied' | 'error'

export function recorderSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined'
}

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
function pickMime(): string | undefined {
  return MIME_CANDIDATES.find((m) => window.MediaRecorder.isTypeSupported?.(m))
}

export interface RecorderApi {
  state: RecorderState
  /** seconds recorded so far (while recording) or the length of the recording */
  seconds: number
  /** 0..1 live input level while recording */
  level: number
  blob: Blob | null
  url: string | null
  start: () => Promise<void>
  stop: () => void
  reset: () => void
}

export function useRecorder(maxSeconds: number): RecorderApi {
  const [state, setState] = useState<RecorderState>(() => (recorderSupported() ? 'idle' : 'unsupported'))
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const [blob, setBlob] = useState<Blob | null>(null)
  const [url, setUrl] = useState<string | null>(null)

  const recorder = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const ctx = useRef<AudioContext | null>(null)
  const analyser = useRef<AnalyserNode | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const startedAt = useRef(0)
  const chunks = useRef<Blob[]>([])
  const urlRef = useRef<string | null>(null)
  const alive = useRef(true)

  const release = useCallback(() => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    analyser.current = null
    if (ctx.current) void ctx.current.close().catch(() => undefined)
    ctx.current = null
  }, [])

  const dropUrl = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    urlRef.current = null
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      const r = recorder.current
      if (r && r.state !== 'inactive') {
        r.onstop = null
        try { r.stop() } catch { /* already stopped */ }
      }
      recorder.current = null
      release()
      dropUrl()
    }
  }, [release, dropUrl])

  const stop = useCallback(() => {
    const r = recorder.current
    if (r && r.state !== 'inactive') r.stop() // onstop builds the blob
  }, [])

  const start = useCallback(async () => {
    if (!recorderSupported()) { setState('unsupported'); return }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!alive.current) { media.getTracks().forEach((t) => t.stop()); return }
      stream.current = media
      dropUrl()
      setBlob(null)
      setUrl(null)
      chunks.current = []
      const mime = pickMime()
      const rec = new MediaRecorder(media, mime ? { mimeType: mime } : undefined)
      recorder.current = rec
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.current.push(e.data) }
      rec.onstop = () => {
        const seconds = Math.min(maxSeconds, (Date.now() - startedAt.current) / 1000)
        release()
        if (!alive.current) return
        const out = new Blob(chunks.current, { type: rec.mimeType || mime || 'audio/webm' })
        if (out.size === 0) { setState('error'); return }
        urlRef.current = URL.createObjectURL(out)
        setBlob(out)
        setUrl(urlRef.current)
        setSeconds(seconds)
        setLevel(0)
        setState('recorded')
      }
      try { // the level meter is a nicety: a browser without AudioContext still records
        const AC = window.AudioContext
        if (AC) {
          ctx.current = new AC()
          const node = ctx.current.createAnalyser()
          node.fftSize = 256
          ctx.current.createMediaStreamSource(media).connect(node)
          analyser.current = node
        }
      } catch { analyser.current = null }
      startedAt.current = Date.now()
      setSeconds(0)
      setState('recording')
      rec.start()
      const buf = new Uint8Array(128)
      timer.current = setInterval(() => {
        const elapsed = (Date.now() - startedAt.current) / 1000
        if (elapsed >= maxSeconds) { setSeconds(maxSeconds); stop(); return }
        setSeconds(elapsed)
        if (analyser.current) {
          analyser.current.getByteTimeDomainData(buf)
          let peak = 0
          for (const v of buf) peak = Math.max(peak, Math.abs(v - 128))
          setLevel(Math.min(1, peak / 64))
        }
      }, 100)
    } catch (e) {
      release()
      const name = (e as { name?: string } | undefined)?.name
      setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'error')
    }
  }, [maxSeconds, release, dropUrl, stop])

  const reset = useCallback(() => {
    const r = recorder.current
    if (r && r.state !== 'inactive') { r.onstop = null; try { r.stop() } catch { /* stopped */ } }
    recorder.current = null
    release()
    dropUrl()
    setBlob(null)
    setUrl(null)
    setSeconds(0)
    setLevel(0)
    setState(recorderSupported() ? 'idle' : 'unsupported')
  }, [release, dropUrl])

  return { state, seconds, level, blob, url, start, stop, reset }
}
