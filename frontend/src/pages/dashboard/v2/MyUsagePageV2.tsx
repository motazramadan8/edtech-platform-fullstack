import { Navigate } from 'react-router-dom'
import { Trans, useTranslation } from 'react-i18next'
import { Info, Sparkles } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Card, Chip, Skeleton } from '@/components/kit'
import { uiLocale } from '@/lib/format'
import { clock, minutesText } from '@/lib/speaking'
import { currentLanguage } from '@/i18n'
import { useGetSpeakingUsageQuery } from '@/services/speakingApi'

function shortDate(iso: string | null | undefined, month: 'short' | 'long'): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(`${uiLocale()}-u-nu-latn`, { day: 'numeric', month }) // Latin digits in both languages, as the board
}

/**
 * /my-usage in the redesign (board LMS-61): the student's speaking minutes this month, what is left and when it
 * renews, and the latest recordings when the API lists them. The endpoint answers 404 while the teacher hides the
 * page: the student is sent home (and the menu entry is not shown, see useSpeakingUsageEntry).
 */
export function MyUsagePageV2() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetSpeakingUsageQuery()
  const month = currentLanguage() === 'ar' ? 'long' : 'short'
  if (isError) return <Navigate to="/dashboard" replace />
  const used = data?.used_minutes ?? 0
  const allowance = data?.allowance_minutes ?? 0
  const left = data?.remaining_minutes ?? Math.max(0, allowance - used)
  const pct = allowance > 0 ? Math.max(0, Math.min(100, (used / allowance) * 100)) : 0
  const renews = shortDate(data?.resets_on, month)
  const rows = data?.recent_recordings ?? []

  return (
    <DashboardLayout>
      <div data-screen="usage-v2" className="flex flex-col gap-5">
        <header className="flex flex-wrap items-center gap-3.5">
          <h1 className="m-0 font-ui-display text-[26px] font-bold leading-snug text-ui-ink md:text-[28px]">{t('usage.title')}</h1>
          <Chip className="gap-1.5 rounded-md"><Sparkles aria-hidden="true" className="h-3 w-3" />{t('speaking.badge')}</Chip>
        </header>

        {isLoading || !data ? (
          <div aria-busy="true"><Skeleton className="h-40 rounded-3xl" /></div>
        ) : (
          <>
            <Card className="flex flex-col gap-4 p-6 sm:px-6 sm:py-7">
              <p className="m-0 flex flex-wrap items-baseline gap-x-3 text-ui-ink">
                <b data-usage-used dir="ltr" className="isolate font-ui-display text-[44px] font-bold leading-none tabular-nums">{minutesText(used)}</b>
                <span className="text-[15px] text-ui-ink-soft">{t('usage.usedOf', { allowance: minutesText(allowance) })}</span>
              </p>
              <div role="progressbar" aria-label={t('usage.progress')} aria-valuemin={0} aria-valuemax={allowance} aria-valuenow={used}
                className="h-2 w-full overflow-hidden rounded-full bg-ui-line">
                <div className="h-full rounded-full bg-ui-primary-ink" style={{ width: `${pct}%` }} />
              </div>
              <p className="m-0 flex flex-wrap gap-x-6 gap-y-1 text-[14px] text-ui-ink-soft">
                <span data-usage-left className="text-ui-ink"><Trans i18nKey="usage.left" values={{ n: minutesText(left) }} components={{ b: <b /> }} /></span>
                {renews && <span data-usage-renews>{t('usage.renews', { date: renews })}</span>}
              </p>
            </Card>

            <p className="m-0 flex items-center gap-3 rounded-2xl bg-ui-sunken px-4 py-3.5 text-[13.5px] text-ui-ink-soft">
              <Info aria-hidden="true" className="h-4 w-4 flex-none text-ui-ink-muted" />{t('usage.note')}
            </p>

            {rows.length > 0 && (
              <Card className="flex flex-col gap-4 p-5 sm:p-[22px]">
                <h2 className="m-0 text-[17px] font-bold text-ui-ink">{t('usage.recent')}</h2>
                <div className="overflow-x-auto rounded-2xl border border-ui-line">
                  <table className="w-full min-w-[480px] border-collapse text-start text-[14px]">
                    <thead>
                      <tr className="bg-ui-sunken text-[12.5px] font-semibold text-ui-ink-muted">
                        <th scope="col" className="w-[50%] px-4 py-3.5 text-start font-semibold">{t('usage.question')}</th>
                        <th scope="col" className="w-[28%] px-4 py-3.5 text-start font-semibold">{t('usage.date')}</th>
                        <th scope="col" className="px-4 py-3.5 text-start font-semibold">{t('usage.minutesUsed')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id} data-usage-row className="border-t border-ui-line">
                          <td className="px-4 py-4 font-bold text-ui-ink">{r.exam_title}</td>
                          <td className="px-4 py-4 text-ui-ink-muted">{shortDate(r.created_at, month)}</td>
                          <td className="px-4 py-4 text-ui-ink-soft"><span dir="ltr" className="isolate tabular-nums">{clock(r.recording_seconds ?? 0)}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  )
}
