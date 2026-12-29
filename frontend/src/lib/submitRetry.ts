/**
 * What the exam page does when a submit fails. No answer, a server error or "too many requests" may pass: after the time is
 * up the page sends again by itself, each time after a longer wait, with some randomness so a whole class whose time ended
 * together does not come back in the same second. Any other refusal will not change by asking again.
 */
const WAITS_S = [2, 5, 10, 20, 30]
const TOO_MANY_WAIT_S = 30

export type SendProblem =
  | { kind: 'retry'; tries: number; waitMs: number }
  /** afterTime: refused when the time was already up, so the page does not send it by itself again */
  | { kind: 'refused'; message: string | null; handedIn: boolean; afterTime: boolean }

/** The server refused it: asking again changes nothing. Anything else may pass. */
export function isRefusal(error: unknown): boolean {
  const status = error && typeof error === 'object' ? (error as { status?: unknown }).status : undefined
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429
}

export function sendProblem(error: unknown, before: SendProblem | null, afterTime: boolean, random = Math.random): SendProblem {
  const { status, data } = (error && typeof error === 'object' ? error : {}) as { status?: unknown; data?: unknown }
  if (isRefusal(error)) {
    const body = (data && typeof data === 'object' ? data : {}) as { detail?: unknown; answers?: unknown; code?: unknown }
    const said = [body.detail, body.answers].flat().find((m): m is string => typeof m === 'string' && m !== '')
    return { kind: 'refused', message: said ?? null, handedIn: body.code === 'attempts_used_up', afterTime }
  }
  const tries = before?.kind === 'retry' ? before.tries + 1 : 1
  const base = Math.max(WAITS_S[Math.min(tries, WAITS_S.length) - 1], status === 429 ? TOO_MANY_WAIT_S : 0)
  return { kind: 'retry', tries, waitMs: Math.round(base * 1000 * (1 + random() / 2)) }
}
