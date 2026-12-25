/** Small pieces shared by the redesigned home, courses and course screens (ui_v2). Tokens only. */
import { CheckCircle2, Clock, Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Chip } from '@/components/kit'
import { formatPrice } from '@/lib/format'
import type { CourseList, ReviewStatus } from '@/types/api'

/** The review status of a result, as ReviewStatusBadge shows it on the current screens. */
export function ReviewChip({ status, pending = 0, byAi = false }: { status?: ReviewStatus; pending?: number; byAi?: boolean }) {
  const { t } = useTranslation()
  if (!status) return null
  if (status === 'PENDING') {
    return <Chip tone="warn"><Clock aria-hidden="true" className="h-3.5 w-3.5" />{t('results.waitingForTeacher', { count: pending || 1 })}</Chip>
  }
  if (status === 'REVIEWED' && !byAi) {
    return <Chip tone="good"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />{t('results.gradedByTeacher')}</Chip>
  }
  return <Chip tone="neutral">{t('results.autoGraded')}</Chip>
}

/** Owned / free / price: the same three states as the current course card and course header. */
export function CourseStatusChip({ course }: { course: CourseList }) {
  const { t } = useTranslation()
  if (course.is_enrolled) {
    return <Chip tone="good"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />{t('course.active')}</Chip>
  }
  if (course.is_free) return <Chip tone="primary">{t('course.free')}</Chip>
  return <Chip tone="accent"><Lock aria-hidden="true" className="h-3.5 w-3.5" />{formatPrice(course.price)}</Chip>
}
