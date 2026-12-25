/**
 * A name for one sitting of an exam, sent with every submit of it, so the server knows a repeat of the same submit even
 * when it has no start on record (the start call failed, or its answer was lost). A sitting whose start is confirmed is
 * already known by `started_at`.
 *
 * Tabs of the same browser share the key of a sitting that nobody has submitted yet. A key that went out with a submit is
 * never given to a new sitting: the server may hold an attempt under it whose answer was lost.
 */

import type { DraftScope } from './examDraft'

export interface SittingKey {
  key: string
  at: number
}

interface Stored extends SittingKey {
  sent?: boolean
  /** the server's started_at of the sitting this key was made for, once the start is confirmed */
  start?: string
}

const PREFIX = 'examSitting:'
/** two tabs that made a key within this time started together, before either could see the other's */
const TOGETHER_MS = 5_000
/** an exam left open longer than this and started again is a new sitting */
const MAX_AGE_MS = 12 * 3600_000

const nameOf = ({ userId, courseId, assessmentId }: DraftScope) => `${PREFIX}${userId}:${courseId}:${assessmentId}`

function newKey(): string {
  // (crypto.randomUUID exists only on https)
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function read(scope: DraftScope): Stored | null {
  try {
    const v = JSON.parse(localStorage.getItem(nameOf(scope)) ?? 'null') as Partial<Stored> | null
    return v && typeof v.key === 'string' && typeof v.at === 'number' ? { key: v.key, at: v.at, sent: v.sent === true, ...(typeof v.start === 'string' ? { start: v.start } : {}) } : null
  } catch {
    return null
  }
}

function write(scope: DraftScope, value: Stored): void {
  try { localStorage.setItem(nameOf(scope), JSON.stringify(value)) } catch { /* storage full or unavailable: this page keeps its own */ }
}

/** The student starts the exam: the key of the sitting another tab has open, else a new one. */
export function openSittingKey(scope: DraftScope): SittingKey {
  const stored = read(scope)
  const age = stored ? Date.now() - stored.at : 0
  if (stored && !stored.sent && age >= 0 && age < MAX_AGE_MS) return { key: stored.key, at: stored.at }
  const mine = { key: newKey(), at: Date.now() }
  write(scope, mine)
  return mine
}

/**
 * The server confirmed the start. A key taken over from another tab whose sitting was a different one (its time ran out
 * meanwhile, and nobody submitted it) is left to that tab: this sitting gets its own.
 */
export function confirmSittingKey(scope: DraftScope, mine: SittingKey, startedAt: string): SittingKey {
  const stored = read(scope)
  if (stored && stored.key !== mine.key) return mine
  if (stored?.start && stored.start !== startedAt) {
    const own = { key: newKey(), at: Date.now() }
    write(scope, { ...own, start: startedAt })
    return own
  }
  write(scope, { ...mine, ...(stored?.sent ? { sent: true } : {}), start: startedAt })
  return mine
}

/** Two tabs started at the same moment and each made a key: both keep the one that was stored last. */
export function agreeSittingKey(scope: DraftScope, mine: SittingKey): SittingKey {
  const stored = read(scope)
  return stored && Math.abs(stored.at - mine.at) < TOGETHER_MS ? { key: stored.key, at: stored.at } : mine
}

/** The key goes out with a submit: from now on no new sitting takes it. */
export function sentSittingKey(scope: DraftScope, mine: SittingKey): void {
  const stored = read(scope)
  if (!stored || stored.key === mine.key) write(scope, { ...mine, sent: true })
}

/** Remove every key in this browser (explicit logout only, like the saved answers). */
export function clearSittingKeys(): void {
  try {
    for (const name of Object.keys(localStorage)) if (name.startsWith(PREFIX)) localStorage.removeItem(name)
  } catch { /* storage unavailable */ }
}
