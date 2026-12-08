import { BRAND } from '@client/brand'
import i18n, { currentLanguage } from '@/i18n'

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_URL}${path}`
}

export function currencyLabel(): string {
  return currentLanguage() === 'ar' ? BRAND.currency.symbolAr : BRAND.currency.code
}

/** Format a price in the brand currency. Backend sends decimals as strings, e.g. "250.00". */
export function formatPrice(price: string | number | null | undefined): string {
  const value = Number(price ?? 0)
  const formatted = new Intl.NumberFormat(currentLanguage() === 'ar' ? 'ar-EG' : 'en-EG', {
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value)
  return i18n.t('common.price', { amount: formatted, currency: currencyLabel() })
}

export function isFreePrice(price: string | number | null | undefined): boolean {
  return Number(price ?? 0) <= 0
}

/** Display name of a bilingual lookup row (nationality, governorate, time slot…) in the UI language. */
export function localName(item: { name_ar?: string; name_en?: string; label_ar?: string; label_en?: string } | null | undefined): string {
  if (!item) return ''
  const ar = item.name_ar ?? item.label_ar ?? ''
  const en = item.name_en ?? item.label_en ?? ''
  return currentLanguage() === 'en' ? en || ar : ar || en
}

/** Locale for dates/numbers in the UI language (Arabic digits in Arabic, Latin in English). */
export function uiLocale(): string {
  return currentLanguage() === 'ar' ? 'ar-EG' : 'en-GB'
}

/** A length in seconds as the video player shows it: m:ss, or h:mm:ss from one hour (Latin digits, always LTR). */
export function formatClock(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`
}
