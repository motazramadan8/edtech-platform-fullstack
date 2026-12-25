/**
 * An exam whose time ended but whose answers did not reach the server yet. The page keeps trying (lib/submitRetry.ts); when
 * the student reloads or closes it meanwhile, the server may already open a new sitting for the next start, and the saved
 * answers of the old one (lib/examDraft.ts) would never be sent. So the whole submit is kept in this browser until the
 * server took or refused it, and the exam page sends it before it offers to start again.
 *
 * Kept per user, course and exam; removed on an explicit logout, like the saved answers.
 */

import type { DraftScope } from './examDraft'

export interface UnsentSubmit {
  duration_seconds: number
  answers: Record<number, { selected_choice_ids: number[]; text_answer: string; recording_id?: number }>
  started_at?: string
  sitting_key?: string
}

const PREFIX = 'examUnsent:'
const nameOf = ({ userId, courseId, assessmentId }: DraftScope) => `${PREFIX}${userId}:${courseId}:${assessmentId}`

export function keepUnsent(scope: DraftScope, submit: UnsentSubmit): void {
  try { localStorage.setItem(nameOf(scope), JSON.stringify(submit)) } catch { /* storage full or unavailable */ }
}

/** The submit that is still waiting, or null. Without a sitting it cannot be sent safely twice, so it is not used. */
export function loadUnsent(scope: DraftScope): UnsentSubmit | null {
  try {
    const v = JSON.parse(localStorage.getItem(nameOf(scope)) ?? 'null') as Partial<UnsentSubmit> | null
    if (!v || typeof v !== 'object' || !v.answers || typeof v.answers !== 'object' || typeof v.duration_seconds !== 'number') return null
    return typeof v.started_at === 'string' || typeof v.sitting_key === 'string' ? (v as UnsentSubmit) : null
  } catch {
    return null
  }
}

/** Every exam of this student that still has one waiting in this browser. */
export function unsentExams(userId: number | string): DraftScope[] {
  const prefix = `${PREFIX}${userId}:`
  try {
    return Object.keys(localStorage).filter((name) => name.startsWith(prefix)).flatMap((name) => {
      const [courseId, assessmentId] = name.slice(prefix.length).split(':').map(Number)
      const scope = { userId, courseId, assessmentId }
      return Number.isInteger(courseId) && Number.isInteger(assessmentId) && loadUnsent(scope) ? [scope] : []
    })
  } catch {
    return []
  }
}

/** Only the submit that was answered: another tab may have stored the one of a later sitting. */
export function dropUnsent(scope: DraftScope, submit: UnsentSubmit): void {
  const stored = loadUnsent(scope)
  if (!stored || stored.started_at !== submit.started_at || stored.sitting_key !== submit.sitting_key) return
  try { localStorage.removeItem(nameOf(scope)) } catch { /* storage unavailable */ }
}

export function clearUnsent(): void {
  try {
    for (const name of Object.keys(localStorage)) if (name.startsWith(PREFIX)) localStorage.removeItem(name)
  } catch { /* storage unavailable */ }
}
