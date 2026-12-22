import { Link, useNavigate } from 'react-router-dom'
import {
  BookOpen, Layers, Lock, CheckCircle2, Calendar,
  LogIn, ShoppingCart, Loader2, Check,
} from 'lucide-react'
import type { CourseList } from '@/types/api'
import { mediaUrl, formatPrice, uiLocale } from '@/lib/format'
import { useAddToCartMutation } from '@/services/paymentsApi'
import { useFeature } from '@/lib/features'
import { useTranslation } from 'react-i18next'

interface Props {
  course: CourseList
}

// Max module titles shown on a card before collapsing into "+N وحدة أخرى".
const MAX_MODULES = 4

function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString(uiLocale(), { day: 'numeric', month: 'long', year: 'numeric' })
}

export function CourseCard({ course }: Props) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [addToCart, { isLoading }] = useAddToCartMutation()
  const salesOn = useFeature('online_sales') // no subscribe button while online sales is off

  const thumbnailSrc = mediaUrl(course.thumbnail)
  const owned = course.is_enrolled
  const locked = !course.has_access && !course.is_free
  const modules = course.modules_preview ?? []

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

  return (
    <div className="flex flex-col rounded-2xl border border-border bg-card overflow-hidden shadow-sm hover:shadow-md transition-shadow duration-200 p-3">
      {/* Clickable media + info */}
      <Link
        to={`/courses/${course.id}`}
        className="group flex flex-col focus-visible:outline-none"
      >
        {/* Thumbnail */}
        <div className="relative aspect-video rounded-xl bg-accent overflow-hidden">
          {thumbnailSrc ? (
            <img
              src={thumbnailSrc}
              alt={course.title}
              loading="lazy"
              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-atlantic/10 to-astral/10">
              <BookOpen className="w-14 h-14 text-atlantic/30" />
            </div>
          )}

          {/* Level badge */}
          {course.english_level_name && (
            <span className="absolute top-2.5 start-2.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-white/90 text-chosen-blue shadow-sm">
              {course.english_level_name}
            </span>
          )}

          {/* Status / price badge */}
          <div className="absolute top-2.5 end-2.5">
            {owned ? (
              <span className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500 text-white shadow-sm">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t('course.active')}
              </span>
            ) : course.is_free ? (
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-astral text-white shadow-sm">
                {t('course.free')}
              </span>
            ) : (
              <span className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-chosen-blue text-gold-light shadow-sm">
                <Lock className="w-3 h-3" />
                {formatPrice(course.price)}
              </span>
            )}
          </div>
        </div>

        {/* Title */}
        <h3 className="font-bold text-[15px] text-foreground leading-snug mt-3 mb-1 line-clamp-2 group-hover:text-astral transition-colors">
          {course.title}
        </h3>

        {/* Price line */}
        {!owned && (
          course.is_free ? (
            <p className="text-sm font-bold text-astral mb-2">{t('course.freePrice')}</p>
          ) : (
            <p className="text-sm font-bold text-astral mb-2">
              {formatPrice(course.price)}
            </p>
          )
        )}

        {course.description && (
          <p className="text-xs text-muted-foreground line-clamp-1 mb-2">{course.description}</p>
        )}

        {/* Units list — capped preview so long courses don't break the card */}
        {modules.length > 0 && (
          <ul className="border-t border-border pt-2.5 mt-1 space-y-1">
            {modules.slice(0, MAX_MODULES).map((m) => (
              <li key={m.id} className="text-[13px] text-muted-foreground truncate">
                {m.title}
              </li>
            ))}
            {course.top_module_count > MAX_MODULES && (
              <li className="text-[12px] font-semibold text-astral">
                {t('course.moreUnits', { count: course.top_module_count - MAX_MODULES })}
              </li>
            )}
          </ul>
        )}

        {/* Meta */}
        <div className="flex items-center gap-3 mt-3 text-[11px] text-muted-foreground/80">
          <span className="flex items-center gap-1">
            <Layers className="w-3.5 h-3.5 text-astral" />
            {t('course.units', { count: course.module_count })}
          </span>
          {course.created_at && (
            <span className="flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5" />
              {formatDate(course.created_at)}
            </span>
          )}
        </div>
      </Link>

      {/* Actions */}
      <div className="flex flex-col gap-2 mt-3 pt-3 border-t border-border">
        <Link
          to={`/courses/${course.id}`}
          className="flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-bold bg-maya/10 text-maya hover:bg-maya/20 transition-colors"
        >
          <LogIn className="w-4 h-4" />
          {t('course.enter')}
        </Link>

        {course.access_expired && (
          <p data-access-expired className="m-0 text-center text-xs font-semibold text-destructive">
            {t('course.accessEnded', { date: formatDate(course.access_expires_at) })}
          </p>
        )}
        {owned ? (
          <div className="flex flex-col items-center justify-center gap-0.5 min-h-11 rounded-xl text-sm font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <span className="flex items-center gap-2"><Check className="w-4 h-4" />{t('course.enrolled')}</span>
            {course.access_expires_at && (
              <span className="text-xs font-medium opacity-80">{t('course.accessUntil', { date: formatDate(course.access_expires_at) })}</span>
            )}
          </div>
        ) : locked && salesOn ? (
          <button
            onClick={handleSubscribe}
            disabled={isLoading}
            className="flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-bold bg-atlantic text-concrete-white hover:bg-astral transition-colors disabled:opacity-60 cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : course.in_cart ? (
              <>
                <ShoppingCart className="w-4 h-4" />
                {t('course.inCartCheckout')}
              </>
            ) : (
              <>
                <ShoppingCart className="w-4 h-4" />
                {t('course.subscribe')}
              </>
            )}
          </button>
        ) : null}
      </div>
    </div>
  )
}
