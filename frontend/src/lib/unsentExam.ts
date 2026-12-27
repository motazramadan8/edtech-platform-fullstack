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

export const sameSitting = (a: UnsentSubmit, b: UnsentSubmit) => a.started_at === b.started_at && a.sitting_key === b.sitting_key

/** The names used for this exam: its own, then one per further sitting (an earlier one may still wait for its turn). */
function namesFor(scope: DraftScope): string[] {
  const own = nameOf(scope)
  try {
    return [own, ...Object.keys(localStorage).filter((name) => name.startsWith(`${own}:`)).sort()]
  } catch {
    return [own]
  }
}

export function keepUnsent(scope: DraftScope, submit: UnsentSubmit): void {
  const own = nameOf(scope)
  const first = read(own)
  const name = !first || sameSitting(first, submit) ? own : `${own}:${submit.sitting_key ?? submit.started_at}`
  try { localStorage.setItem(name, JSON.stringify(submit)) } catch { /* storage full or unavailable */ }
}

/** A submit of this exam that is still waiting, or null. */
export function loadUnsent(scope: DraftScope): UnsentSubmit | null {
  for (const name of namesFor(scope)) {
    const submit = read(name)
    if (submit) return submit
  }
  return null
}

/** Without a sitting it cannot be sent safely twice, so it is not used. */
function read(name: string): UnsentSubmit | null {
  try {
    const v = JSON.parse(localStorage.getItem(name) ?? 'null') as Partial<UnsentSubmit> | null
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
    const names = Object.keys(localStorage).filter((name) => name.startsWith(prefix))
    // two sittings of one exam have two names: one entry, whose hook sends both in turn
    const exams = new Set(names.map((name) => name.slice(prefix.length).split(':', 2).join(':')))
    return [...exams].flatMap((exam) => {
      const [courseId, assessmentId] = exam.split(':').map(Number)
      const scope = { userId, courseId, assessmentId }
      return Number.isInteger(courseId) && Number.isInteger(assessmentId) && loadUnsent(scope) ? [scope] : []
    })
  } catch {
    return []
  }
}

/** Only the submit that was answered: another tab may have stored the one of a later sitting. */
export function dropUnsent(scope: DraftScope, submit: UnsentSubmit): void {
  for (const name of namesFor(scope)) {
    const stored = read(name)
    if (!stored || !sameSitting(stored, submit)) continue
    try { localStorage.removeItem(name) } catch { /* storage unavailable */ }
  }
}

/** The server cannot use one recording (it belongs to another sitting): the same submit without it, else null. */
export function withoutRecording(submit: UnsentSubmit, error: unknown): UnsentSubmit | null {
  const { status, data } = (error && typeof error === 'object' ? error : {}) as { status?: unknown; data?: unknown }
  const { code, question_id } = (data && typeof data === 'object' ? data : {}) as { code?: unknown; question_id?: unknown }
  const answer = submit.answers[Number(question_id)]
  if (status !== 400 || code !== 'bad_recording' || answer?.recording_id === undefined) return null
  const rest = { ...answer }
  delete rest.recording_id
  return { ...submit, answers: { ...submit.answers, [Number(question_id)]: rest } }
}

/**
 * Sends a submit whose time is over: nobody can record again, so an unusable recording must not take the other answers with
 * it. Each round leaves out one recording, so this ends.
 */
export async function sendFinal<T>(scope: DraftScope | undefined, submit: UnsentSubmit, send: (body: UnsentSubmit) => Promise<T>): Promise<T> {
  for (let body = submit; ;) {
    try {
      return await send(body)
    } catch (error) {
      const rest = withoutRecording(body, error)
      if (!rest) throw error
      body = rest
      if (scope) keepUnsent(scope, body)
    }
  }
}

export function clearUnsent(): void {
  try {
    for (const name of Object.keys(localStorage)) if (name.startsWith(PREFIX)) localStorage.removeItem(name)
  } catch { /* storage unavailable */ }
}
