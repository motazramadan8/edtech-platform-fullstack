/** An exam lock (backend courses/locks.py): content answers 403 {code: 'locked', locked_by: {assessment_id, title, min_score_pct}}. */
export interface LockedBy { assessment_id: number; title: string; min_score_pct: number | null }

export function lockedByOf(error: unknown): LockedBy | null {
  const e = error as { status?: number | string; data?: { code?: string; locked_by?: LockedBy } } | undefined
  if (e?.status === 403 && e.data?.code === 'locked' && e.data.locked_by) return e.data.locked_by
  return null
}

/** Access to the course ended (backend payments/access.py: 403 {code: 'access_expired'}): results stay, content is closed. */
export function accessExpiredOf(error: unknown): boolean {
  const e = error as { status?: number | string; data?: { code?: string } } | undefined
  return e?.status === 403 && e.data?.code === 'access_expired'
}
