/** Formatting shared by the parent home's current and redesigned screens (moved from ParentDashboard.tsx). */
import i18n from '@/i18n'
import { uiLocale } from '@/lib/format'

export function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime()
  const m = Math.floor(diff / 60000)
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  const rtf = new Intl.RelativeTimeFormat(uiLocale(), { numeric: 'auto' })
  if (m < 1) return i18n.t('parent.now')
  if (m < 60) return rtf.format(-m, 'minute')
  if (h < 24) return rtf.format(-h, 'hour')
  if (d < 7) return rtf.format(-d, 'day')
  return new Date(isoString).toLocaleDateString(uiLocale(), { month: 'short', day: 'numeric' })
}

export function formatWatchTime(minutes: number): string {
  if (minutes < 1) return i18n.t('common.minAbbr', { n: 0 })
  if (minutes < 60) return i18n.t('parent.minutes', { n: Math.round(minutes) })
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return m > 0 ? i18n.t('parent.hoursMinutes', { h, m }) : i18n.t('parent.hours', { n: h })
}

export function formatHour(h: number): string {
  const d = new Date()
  d.setHours(h, 0, 0, 0)
  return d.toLocaleTimeString(uiLocale(), { hour: 'numeric', hour12: true })
}
