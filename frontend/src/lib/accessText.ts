import type { TFunction } from 'i18next'
import { uiLocale } from '@/lib/format'

/** What a purchase buys: lifetime access, N days from approval, or access until a fixed date (flag course_access_duration). */
export function accessText(t: TFunction, limit: { days: number | null; until: string | null } | null | undefined): string {
  if (limit?.days) return t('purchase.accessDays', { count: limit.days })
  if (limit?.until) {
    const date = new Date(`${limit.until}T12:00:00`).toLocaleDateString(uiLocale(), { day: 'numeric', month: 'long', year: 'numeric' })
    return t('purchase.accessUntil', { date })
  }
  return t('purchase.fullAccess')
}
