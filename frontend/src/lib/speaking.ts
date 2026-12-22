/** Pure helpers of the Speaking answer and the My usage page (no React, no network). */
import { MINUTES_USED_UP } from '@/services/speakingApi'
import type { SpeakingPolicy } from '@/types/api'

export const MIN_SECONDS = 5
export const MAX_SECONDS = 30

/** The cap of one recording: the question's value, kept inside 5..30. */
export function capSeconds(v: number | null | undefined): number {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n)) return MAX_SECONDS
  return Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, n))
}

/** 14 -> "0:14", 75 -> "1:15". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Minutes as a short number: 12 -> "12", 8.5 -> "8.5" (never more than one decimal). */
export function minutesText(m: number): string {
  const r = Math.round(m * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

export function isRtlLanguage(language: string | undefined): boolean {
  return /^(ar|he|fa|ur)\b/i.test(language ?? '')
}

const stripWord = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/** The reference text split into words, each flagged when the reviewer listed it as a word to practise. */
export function markWords(reference: string, errors: string[] | undefined): { word: string; bad: boolean }[] {
  const bad = new Set((errors ?? []).map(stripWord).filter(Boolean))
  return reference.split(/\s+/).filter(Boolean).map((word) => ({ word, bad: bad.has(stripWord(word)) }))
}

/** The share of a criterion's points, 0..100, for its bar. */
export function pointsPct(points: number, max: number): number {
  return max > 0 ? Math.max(0, Math.min(100, Math.round((points / max) * 100))) : 0
}

export const POLICY_KEY: Record<SpeakingPolicy, string> = {
  remove_from_total: 'speaking.policy.remove_from_total',
  zero: 'speaking.policy.zero',
  teacher_decides: 'speaking.policy.teacher_decides',
}

/** The upload refused because the minutes are used up (403 `{code:'minutes_used_up'}`). */
export function usedUpFrom(error: unknown): { resets_on?: string | null; out_of_minutes_policy?: SpeakingPolicy } | null {
  const e = error as { status?: number; data?: { code?: string; resets_on?: string | null; out_of_minutes_policy?: SpeakingPolicy } } | undefined
  if (e?.status === 403 && e.data?.code === MINUTES_USED_UP) return { resets_on: e.data.resets_on, out_of_minutes_policy: e.data.out_of_minutes_policy }
  return null
}

// ── Silence trimming (the service trims too; this keeps the upload, and the minutes, short) ──────────────────

/** First and last sample above the threshold, with a little padding kept so no word is clipped. */
export function trimRange(samples: Float32Array, rate: number, threshold = 0.015, padSeconds = 0.15): [number, number] {
  let a = 0
  let b = samples.length - 1
  while (a < b && Math.abs(samples[a]) < threshold) a++
  while (b > a && Math.abs(samples[b]) < threshold) b--
  if (b - a < rate * 0.2) return [0, samples.length] // all silence or a click: send it whole
  const pad = Math.round(padSeconds * rate)
  return [Math.max(0, a - pad), Math.min(samples.length, b + pad + 1)]
}

/** 16-bit mono PCM WAV. */
export function encodeWav(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  str(36, 'data'); v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([buf], { type: 'audio/wav' })
}

/**
 * Decode the recording in the browser, cut the silence at both ends and return a small WAV. Any failure (no
 * AudioContext, an undecodable blob) returns the original recording: the service trims as well.
 */
export async function trimRecording(blob: Blob): Promise<{ blob: Blob; filename: string; seconds: number | null }> {
  const ext = blob.type.includes('ogg') ? 'ogg' : blob.type.includes('wav') ? 'wav' : 'webm'
  const original = { blob, filename: `answer.${ext}`, seconds: null }
  try {
    const Ctx: typeof AudioContext | undefined = window.AudioContext
    if (!Ctx) return original
    const ctx = new Ctx()
    try {
      const decoded = await ctx.decodeAudioData(await blob.arrayBuffer())
      const data = decoded.getChannelData(0)
      const [a, b] = trimRange(data, decoded.sampleRate)
      const out = encodeWav(data.slice(a, b), decoded.sampleRate)
      return { blob: out, filename: 'answer.wav', seconds: (b - a) / decoded.sampleRate }
    } finally {
      void ctx.close()
    }
  } catch {
    return original
  }
}
