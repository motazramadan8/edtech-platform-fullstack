import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LockedBy } from '@/lib/lockedBy'

/** "This lesson is locked until you finish <exam>" with a link to it (exam locks, backend courses/locks.py). */
export function LockedNotice({ courseId, by }: { courseId: number; by: LockedBy }) {
  const { t } = useTranslation()
  return (
    <div role="status" data-locked className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border px-6 py-16 text-center text-muted-foreground">
      <Lock className="h-10 w-10 opacity-50" aria-hidden="true" />
      <p className="m-0 font-semibold text-foreground">{t('locked.title')}</p>
      <p className="m-0 text-sm">{by.min_score_pct ? t('locked.bodyMin', { title: by.title, pct: by.min_score_pct }) : t('locked.body', { title: by.title })}</p>
      <Link to={`/courses/${courseId}/assessments/${by.assessment_id}`} className="text-sm font-semibold text-primary hover:underline">{t('locked.go')}</Link>
    </div>
  )
}
