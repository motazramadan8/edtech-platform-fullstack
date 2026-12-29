import { useTranslation } from 'react-i18next'
import { EyeOff } from 'lucide-react'
import { uiLocale } from '@/lib/format'

/** Only the grade shows for now: says when the answer details open (a date, or when the teacher releases them). The
 *  server sends no details meanwhile (backend courses/results_detail.py); this only explains why they are missing. */
export function DetailsHidden({ openAt, className }: { openAt?: string | null; className: string }) {
  const { t } = useTranslation()
  const date = openAt ? new Date(openAt).toLocaleString(uiLocale(), { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', numberingSystem: 'latn' }) : null
  return (
    <p role="note" data-details-hidden className={`m-0 flex items-start gap-2 text-sm leading-relaxed ${className}`}>
      <EyeOff aria-hidden="true" className="mt-1 h-4 w-4 flex-none" />
      <span>{date ? t('results.detailsOpenOn', { date }) : t('results.detailsOnRelease')}</span>
    </p>
  )
}
