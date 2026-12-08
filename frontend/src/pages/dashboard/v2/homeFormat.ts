/** Formatting for the redesigned student home (DashboardV2). */
import type { FamilyAttempt } from '@/types/api'

/** Study minutes as the tile shows them: minutes under an hour, else hours with one decimal ("9.5 س"). */
export function studyTime(minutes: number): { key: 'home.minutes' | 'home.hours'; count: number } {
  if (minutes < 60) return { key: 'home.minutes', count: minutes }
  return { key: 'home.hours', count: Math.round(minutes / 6) / 10 }
}

/**
 * A result as marks, like the board ("18 / 20"). The percentage while written answers await the teacher (the marks
 * so far leave them out and would read as a low grade) and when the attempt has no total.
 */
export function marks(r: Pick<FamilyAttempt, 'marks_awarded' | 'total_marks' | 'grade_pct' | 'review_status'>): string {
  const total = r.total_marks === null || r.total_marks === undefined ? NaN : Number(r.total_marks)
  if (r.review_status === 'PENDING' || !Number.isFinite(total) || total <= 0) return `${Math.round(r.grade_pct)}%`
  return `${Number(r.marks_awarded)} / ${total}`
}
