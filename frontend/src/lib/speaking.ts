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

export interface WordError { word: string; type?: string; index?: number; explanation?: string }
export interface MarkedWord { word: string; error?: WordError; /** left out by the student */ missing?: boolean }

/** Pairs of positions [reference, heard] of the cheapest edit from one text to the other; -1 = no counterpart. */
function align(a: string[], b: string[]): [number, number][] {
  const cost = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      cost[i][j] = Math.min(cost[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), cost[i - 1][j] + 1, cost[i][j - 1] + 1)
    }
  }
  const out: [number, number][] = []
  let i = a.length
  let j = b.length
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && cost[i][j] === cost[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) out.push([--i, --j])
    else if (i > 0 && cost[i][j] === cost[i - 1][j] + 1) out.push([--i, -1])
    else out.push([-1, --j])
  }
  return out.reverse()
}

/** What the student said, word by word, each wrong word with its error. A wrong word they never said stands in its
 * place, `missing`. An error's `index` is its place in the reference text; without a usable one it marks every matching
 * word. With no transcript the reference text is shown instead. */
export function markTranscript(reference: string, transcript: string, errors: WordError[] | undefined): MarkedWord[] {
  const list = (errors ?? []).filter((e) => typeof e?.word === 'string')
  const split = (s: string) => s.split(/\s+/).filter(Boolean)
  const ref = split(reference)
  const refKeys = ref.map(stripWord)
  const byRef = new Map<number, WordError>()
  const byText = new Map<string, WordError>()
  for (const e of list) {
    const key = stripWord(e.word)
    if (Number.isInteger(e.index) && refKeys[e.index as number] === key) byRef.set(e.index as number, e)
    else if (key) byText.set(key, e)
  }
  refKeys.forEach((key, i) => { const e = byText.get(key); if (e && !byRef.has(i)) byRef.set(i, e) })
  const heard = split(transcript)
  if (!heard.length) return ref.map((word, i) => ({ word, error: byRef.get(i) }))
  return align(refKeys, heard.map(stripWord)).flatMap(([r, h]): MarkedWord[] => {
    const error = r >= 0 ? byRef.get(r) : undefined
    if (h < 0) return error ? [{ word: ref[r], error, missing: true }] : []
    return [{ word: heard[h], error: error ?? byText.get(stripWord(heard[h])) }]
  })
}

const OMITTED = /^(omission|omitted|missing|incomplete)$/i
/** What to say about a wrong word when the reviewer sent no explanation. */
export const wordErrorKey = (type?: string) => (OMITTED.test(type ?? '') ? 'speaking.wordMissing' : 'speaking.wordUnclear')

export const CRITERIA = ['accuracy', 'fluency', 'completeness'] as const

/** Rows of the result: the points of each criterion present, with its maximum only when the question says it. */
export function criterionRows(points: Record<string, string | undefined> | undefined, caps: Record<string, string | number> | undefined) {
  return CRITERIA.filter((k) => points?.[k] !== undefined).map((key) => {
    const got = Number(points![key])
    const max = caps?.[key] !== undefined ? Number(caps[key]) : null
    return { key, points: got, max: max !== null && Number.isFinite(max) ? max : null }
  })
}

/** "3" / "3.5" / "3.7": backend decimals shown with at most one decimal and no trailing zero (display only). */
export const pointsText = (n: number) => String(Math.round(n * 10) / 10)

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

/** A random id for one recording (getRandomValues also works on plain http, randomUUID does not). */
export function newTakeId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The recording was refused because every attempt is used: the id of the last one the server has (its answer may have
 *  been lost on the way, so the page does not know it). Undefined for any other error. */
export function lastTakeWhenFull(error: unknown): number | null | undefined {
  const e = error as { status?: number; data?: { code?: string; latest_recording_id?: number | null } } | undefined
  return e?.status === 403 && e.data?.code === 'max_attempts' ? e.data.latest_recording_id ?? null : undefined
}

/** The server refused the recording: this exam was already submitted (in another tab, say) and not started again. */
export function isExamSubmitted(error: unknown): boolean {
  const e = error as { status?: number; data?: { code?: string } } | undefined
  return e?.status === 403 && e.data?.code === 'exam_submitted'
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

export const WAV_RATE = 16000
/** The service takes WAV only, 16 kHz mono PCM, at most 2 MiB. */
export const MAX_WAV_BYTES = 2 * 1024 * 1024

/** Average the channels into one. */
export function toMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]
  const out = new Float32Array(channels[0].length)
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length
  return out
}

/** Linear-interpolation resample (with a box average when going down, so high tones do not alias). */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples
  const n = Math.max(1, Math.floor((samples.length * to) / from))
  const out = new Float32Array(n)
  const ratio = from / to
  for (let i = 0; i < n; i++) {
    const start = i * ratio
    const end = Math.min(samples.length, Math.max(start + 1, (i + 1) * ratio))
    let sum = 0
    let count = 0
    for (let j = Math.floor(start); j < Math.ceil(end) && j < samples.length; j++) { sum += samples[j]; count++ }
    out[i] = count ? sum / count : 0
  }
  return out
}

export class EncodeError extends Error {}

/**
 * Decode the recording in the browser, cut the silence at both ends, and encode 16 kHz mono 16-bit PCM WAV (the
 * only format the service accepts). There is no fallback to the original blob: any failure (no AudioContext, an
 * undecodable recording, more than 2 MiB) throws EncodeError and the student records again.
 */
export async function encodeRecording(blob: Blob): Promise<{ blob: Blob; filename: string; seconds: number }> {
  try {
    const Ctx: typeof AudioContext | undefined = window.AudioContext
    if (!Ctx) throw new EncodeError('no AudioContext')
    const ctx = new Ctx()
    try {
      const decoded = await ctx.decodeAudioData(await blob.arrayBuffer())
      const mono = toMono(Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i)))
      const [a, b] = trimRange(mono, decoded.sampleRate)
      const pcm = resample(mono.slice(a, b), decoded.sampleRate, WAV_RATE)
      const out = encodeWav(pcm, WAV_RATE)
      if (out.size > MAX_WAV_BYTES) throw new EncodeError('too large')
      return { blob: out, filename: 'answer.wav', seconds: pcm.length / WAV_RATE }
    } finally {
      void ctx.close()
    }
  } catch (e) {
    throw e instanceof EncodeError ? e : new EncodeError(e instanceof Error ? e.message : 'encode failed')
  }
}
