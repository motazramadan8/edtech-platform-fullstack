import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LockedBy } from '@/lib/lockedBy'
import { accessExpiredOf, lockedByOf } from '@/lib/lockedBy'

/** "This lesson is locked until you finish <exam>" with a link to it (exam locks, backend courses/locks.py).
 *  `v2`: the redesigned screens' colour tokens (ui-*); the current screens keep theirs. */
export function LockedNotice({ courseId, by, v2 = false }: { courseId: number; by: LockedBy; v2?: boolean }) {
  const { t } = useTranslation()
  const c = v2
    ? { box: 'border-ui-line-strong bg-ui-card text-ui-ink-muted', title: 'text-ui-ink', link: 'text-ui-primary-ink' }
    : { box: 'border-border text-muted-foreground', title: 'text-foreground', link: 'text-primary' }
  return (
    <div role="status" data-locked className={`flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-6 py-16 text-center ${c.box}`}>
      <Lock className="h-10 w-10 opacity-50" aria-hidden="true" />
      <p className={`m-0 font-semibold ${c.title}`}>{t('locked.title')}</p>
      <p className="m-0 text-sm">{by.min_score_pct ? t('locked.bodyMin', { title: by.title, pct: by.min_score_pct }) : t('locked.body', { title: by.title })}</p>
      <Link to={`/courses/${courseId}/assessments/${by.assessment_id}`} className={`text-sm font-semibold hover:underline ${c.link}`}>{t('locked.go')}</Link>
    </div>
  )
}

/** "Your access to this course ended": renew from the course page. */
export function ExpiredNotice({ courseId, v2 = false }: { courseId: number; v2?: boolean }) {
  const { t } = useTranslation()
  const box = v2 ? 'border-ui-line-strong bg-ui-card text-ui-ink-muted' : 'border-border text-muted-foreground'
  const title = v2 ? 'text-ui-ink' : 'text-foreground'
  const link = v2 ? 'text-ui-primary-ink' : 'text-primary'
  return (
    <div role="status" data-access-expired className={`flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-6 py-16 text-center ${box}`}>
      <Lock className="h-10 w-10 opacity-50" aria-hidden="true" />
      <p className={`m-0 font-semibold ${title}`}>{t('expired.title')}</p>
      <p className="m-0 text-sm">{t('expired.body')}</p>
      <Link to={`/courses/${courseId}`} className={`text-sm font-semibold hover:underline ${link}`}>{t('expired.go')}</Link>
    </div>
  )
}

/** The notice for a refused course item (exam lock, or access ended), or null for any other error. */
export function AccessProblem({ courseId, error, v2 = false }: { courseId: number; error: unknown; v2?: boolean }) {
  const by = lockedByOf(error)
  if (by) return <LockedNotice courseId={courseId} by={by} v2={v2} />
  if (accessExpiredOf(error)) return <ExpiredNotice courseId={courseId} v2={v2} />
  return null
}
