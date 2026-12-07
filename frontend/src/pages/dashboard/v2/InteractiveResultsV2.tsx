import { useTranslation } from 'react-i18next'
import { CheckCircle2, Clock3, MessageCircleQuestion, XCircle } from 'lucide-react'
import { Card, EmptyState } from '@/components/kit'
import { useGetMyInteractiveResultsQuery } from '@/services/interactiveApi'

function fmt(seconds: number) {
  const m = Math.floor(seconds / 60)
  return `${m}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * "Interactive questions" of the redesigned results page (ui_v2): the same single call and the same content as
 * InteractiveResultsSection, a separate category that is never part of the exam totals. The page mounts it
 * inside the same `FeatureGate feature="interactive_questions"` as the current page.
 */
export function InteractiveResultsV2() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetMyInteractiveResultsQuery()
  if (isLoading) return null

  return (
    <section aria-labelledby="interactive-results" className="flex flex-col gap-4">
      <h2 id="interactive-results" className="m-0 flex items-center gap-2 font-ui-display text-[22px] font-bold text-ui-ink">
        <MessageCircleQuestion aria-hidden="true" className="h-5 w-5 text-ui-primary-ink" />{t('interactive.resultsTitle')}
      </h2>
      {isError ? (
        <p className="m-0 text-sm text-ui-bad">{t('results.loadError')}</p>
      ) : !data?.lectures.length ? (
        <EmptyState icon={<MessageCircleQuestion className="h-7 w-7" />} title={t('interactive.noResults')} />
      ) : (
        <>
          <p className="m-0 text-sm text-ui-ink-soft">
            {t('interactive.summary', { completed: data.summary.completed, total: data.summary.checkpoints, first: data.summary.first_try_correct })}
          </p>
          {data.lectures.map((l) => (
            <Card key={l.lecture_id} className="flex flex-col gap-1 p-5">
              <p className="m-0 font-semibold text-ui-ink" dir="auto">{l.lecture_title}</p>
              {l.course_title && <p className="m-0 text-xs text-ui-ink-muted" dir="auto">{l.course_title}</p>}
              <ul className="m-0 mt-2 list-none divide-y divide-ui-line p-0">
                {l.items.map((it) => {
                  const last = it.attempts[it.attempts.length - 1]
                  return (
                    <li key={it.checkpoint_id} className="flex items-center gap-3 py-2.5 text-sm text-ui-ink">
                      <span className="w-12 flex-none text-xs tabular-nums text-ui-ink-muted" dir="ltr">{fmt(it.at_seconds)}</span>
                      <span dir="auto" className="flex-1 truncate text-start">{it.question_text}</span>
                      <span className="text-xs text-ui-ink-muted">{t('interactive.attempts', { count: it.attempts.length })}</span>
                      {it.pending_review ? <Clock3 className="h-4 w-4 text-ui-warn" aria-label={t('interactive.pendingReview')} />
                        : last?.is_correct ? <CheckCircle2 className="h-4 w-4 text-ui-good" aria-label={t('interactive.correct')} />
                          : <XCircle className="h-4 w-4 text-ui-bad" aria-label={t('interactive.wrong')} />}
                    </li>
                  )
                })}
              </ul>
            </Card>
          ))}
        </>
      )}
    </section>
  )
}
