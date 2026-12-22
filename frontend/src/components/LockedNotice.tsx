import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LockedBy } from '@/lib/lockedBy'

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
