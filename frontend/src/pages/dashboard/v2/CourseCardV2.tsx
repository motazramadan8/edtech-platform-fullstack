import { Link, useNavigate } from 'react-router-dom'
import { BookOpen, Loader2, ShoppingCart } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Card, Chip, ProgressBar, buttonClass } from '@/components/kit'
import { mediaUrl, uiLocale } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAddToCartMutation } from '@/services/paymentsApi'
import { useFeature } from '@/lib/features'
import type { CourseList, ParentCourseProgress } from '@/types/api'
import { CourseStatusChip } from './shared'

function shortDate(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString(uiLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) : ''
}

/**
 * The course grid card of the redesign (§2.2 CourseCard). Same link and the same subscribe path as the current
 * card (components/dashboard/CourseCard.tsx): the card opens /courses/:id; on a locked course "subscribe" adds
 * it to the cart (unless it is already there) and goes to /checkout. `progress` comes from the overview the
 * caller already loaded; without it no bar is shown (never a made-up 0).
 */
export function CourseCardV2({ course, progress, active = false }: {
  course: CourseList
  progress?: ParentCourseProgress
  active?: boolean
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [addToCart, { isLoading }] = useAddToCartMutation()
  const salesOn = useFeature('online_sales') // no subscribe button while online sales is off, as the current card

  const thumbnailSrc = mediaUrl(course.thumbnail)
  const locked = !course.has_access && !course.is_free

  async function handleSubscribe() {
    if (course.in_cart) {
      navigate('/checkout')
      return
    }
    try {
      await addToCart(course.id).unwrap()
    } catch {
      /* already owned / in cart — state refetches */
    }
    navigate('/checkout')
  }

  const showProgress = !!progress && progress.total_lectures > 0
  const pct = showProgress ? Math.round(progress.completion_pct) : 0

  return (
    <Card className="relative flex flex-col overflow-hidden" data-course-card={course.id}>
      {/* The "active" outline drawn above the card's picture (an outline on the card itself sits under it). */}
      {active && <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-[1] rounded-3xl border-[2.5px] border-ui-primary-ink" />}
      <Link
        to={`/courses/${course.id}`}
        className="group flex flex-1 flex-col rounded-3xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-primary-ink"
      >
        <div className="relative flex h-[150px] items-center justify-center overflow-hidden bg-ui-tint-primary">
          {thumbnailSrc ? (
            <img src={thumbnailSrc} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <BookOpen aria-hidden="true" className="h-14 w-14 text-ui-primary-ink" />
          )}
          <span className="absolute top-3 start-3"><CourseStatusChip course={course} /></span>
        </div>
        <div className="flex flex-1 flex-col gap-1.5 px-5 pt-4 pb-5">
          <h3 className="m-0 line-clamp-2 text-base font-semibold text-ui-ink group-hover:text-ui-primary-ink" dir="auto">
            {course.title}
          </h3>
          <span className="text-[13px] text-ui-ink-muted">
            {t('course.units', { count: course.module_count })}
            {course.lecture_count > 0 && <> · {t('course.videos', { count: course.lecture_count })}</>}
          </span>
          {course.access_expired && (
            <span data-access-expired><Chip tone="bad" className="mt-1">{t('course.accessEnded', { date: shortDate(course.access_expires_at) })}</Chip></span>
          )}
          {!course.access_expired && course.access_expires_at && (
            <span data-access-until><Chip tone="neutral" className="mt-1">{t('course.accessUntil', { date: shortDate(course.access_expires_at) })}</Chip></span>
          )}
          {course.english_level_name && (
            <span><Chip tone="neutral" className="mt-1">{course.english_level_name}</Chip></span>
          )}
          {showProgress && (
            <div className="mt-auto flex flex-col gap-2 pt-3">
              <ProgressBar value={pct} label={t('home.lessonsOpened')} />
              <div className="flex justify-between gap-2 text-[12.5px] text-ui-ink-soft">
                <span>
                  {progress.lectures_watched > 0
                    ? t('course.openedOf', { watched: progress.lectures_watched, total: progress.total_lectures })
                    : t('course.notStarted')}
                </span>
                <b className="text-ui-ink tabular-nums">{pct}%</b>
              </div>
            </div>
          )}
        </div>
      </Link>
      {locked && salesOn && (
        <div className="px-5 pb-5">
          <button type="button" onClick={handleSubscribe} disabled={isLoading} className={buttonClass('primary', 'w-full')}>
            {isLoading ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <ShoppingCart aria-hidden="true" className="h-4 w-4" />
                {course.in_cart ? t('course.inCartCheckout') : t('course.subscribe')}
              </>
            )}
          </button>
        </div>
      )}
    </Card>
  )
}

/** The cards' grid: the same columns on home and on /courses. */
export function CourseGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('grid grid-cols-1 gap-5 sm:grid-cols-2', className)}>{children}</div>
}
