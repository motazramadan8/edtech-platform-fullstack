/**
 * Exam answers that survive a reload (owner decision, before any client goes live).
 *
 * While a student answers, the page keeps a copy of the answers (and the "marked for review" flags) in this
 * browser's localStorage. The copy is keyed by the user, the course, the assessment and the server start
 * (its `started_at`, from POST …/start/). The server returns the same start while it is still open (SEC-3), so
 * after a reload or a return the page gets the same key back and restores the answers; a new start (after the
 * time and grace are over, or after a submit) has a new `started_at`, so old answers are never restored into it.
 * Old answers that were never submitted stay in this browser: a student whose page was closed when the time ran out
 * must not lose them by starting again. Nothing sends or shows them yet.
 *
 * Only the student's own choices are kept (question ids, choice ids, typed text). Nothing secret: no token, no
 * correct answer, no question text. The copy is removed after a successful submit and on an explicit logout
 * (`clearExamDrafts`, called from `logout` in lib/session.ts). A forced sign-out (failed token refresh) keeps it,
 * so the answers come back after the student signs in again (owner decision, QUESTIONS §15).
 */

export interface DraftAnswer {
  selectedIds: number[]
  text: string
  /** a Speaking answer: the recording the student chose */
  recordingId?: number
}

export interface ExamDraft {
  answers: Record<number, DraftAnswer>
  marked: Record<number, boolean>
}

const PREFIX = 'examDraft:'

export interface DraftScope {
  userId: number | string
  courseId: number
  assessmentId: number
}

function scopePrefix({ userId, courseId, assessmentId }: DraftScope): string {
  return `${PREFIX}${userId}:${courseId}:${assessmentId}:`
}

/** The storage key for one server start of one exam, for one user. */
export function examDraftKey(scope: DraftScope, startedAt: string): string {
  return `${scopePrefix(scope)}${startedAt}`
}

function storageKeys(): string[] {
  const keys: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k !== null) keys.push(k)
    }
  } catch { /* storage unavailable */ }
  return keys
}

function isIdList(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((n) => typeof n === 'number' && Number.isFinite(n))
}

/** Read a saved draft; anything malformed is ignored (treated as no draft). */
export function loadExamDraft(key: string): ExamDraft | null {
  let raw: string | null = null
  try { raw = localStorage.getItem(key) } catch { return null }
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const { answers, marked } = parsed as { answers?: unknown; marked?: unknown }
    const out: ExamDraft = { answers: {}, marked: {} }
    if (answers && typeof answers === 'object') {
      for (const [qid, a] of Object.entries(answers as Record<string, unknown>)) {
        const id = Number(qid)
        if (!Number.isFinite(id) || !a || typeof a !== 'object') continue
        const { selectedIds, text, recordingId } = a as { selectedIds?: unknown; text?: unknown; recordingId?: unknown }
        if (!isIdList(selectedIds) || typeof text !== 'string') continue
        out.answers[id] = { selectedIds, text, ...(typeof recordingId === 'number' && Number.isFinite(recordingId) ? { recordingId } : {}) }
      }
    }
    if (marked && typeof marked === 'object') {
      for (const [qid, m] of Object.entries(marked as Record<string, unknown>)) {
        const id = Number(qid)
        if (Number.isFinite(id) && m === true) out.marked[id] = true
      }
    }
    return out
  } catch {
    return null
  }
}

export function saveExamDraft(key: string, draft: ExamDraft): void {
  try { localStorage.setItem(key, JSON.stringify(draft)) } catch { /* storage full or unavailable */ }
}

export function removeExamDraft(key: string): void {
  try { localStorage.removeItem(key) } catch { /* storage unavailable */ }
}

const isAnswered = (a: DraftAnswer) => a.selectedIds.length > 0 || a.text.trim() !== '' || a.recordingId !== undefined

/** Drop this user's older drafts of the exam that hold no answer. One with answers was never submitted, so it is kept. */
export function pruneExamDrafts(scope: DraftScope, keepKey: string): void {
  const prefix = scopePrefix(scope)
  for (const k of storageKeys()) {
    if (!k.startsWith(prefix) || k === keepKey) continue
    if (!Object.values(loadExamDraft(k)?.answers ?? {}).some(isAnswered)) removeExamDraft(k)
  }
}

/** Remove every saved exam draft in this browser (explicit logout only). */
export function clearExamDrafts(): void {
  for (const k of storageKeys()) {
    if (k.startsWith(PREFIX)) removeExamDraft(k)
  }
}
