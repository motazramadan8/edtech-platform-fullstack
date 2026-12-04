import { useTranslation } from 'react-i18next'
import { CheckCircle2, Clock3, MessageCircleQuestion, XCircle } from 'lucide-react'
import { useGetMyInteractiveResultsQuery } from '@/services/interactiveApi'

function fmt(seconds: number) {
  const m = Math.floor(seconds / 60)
  return `${m}:${String(seconds % 60).padStart(2, '0')}`
}

/** "Interactive questions": a separate category; never part of the exam totals above it. */
export function InteractiveResultsSection() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetMyInteractiveResultsQuery()
  if (isLoading) return null

  return (
    <section aria-labelledby="interactive-results">
      <h2 id="interactive-results" className="mb-3 flex items-center gap-2 text-sm font-bold text-foreground">
        <MessageCircleQuestion className="h-4 w-4 text-gold" /> {t('interactive.resultsTitle')}
      </h2>
      {isError ? (
        <p className="text-sm text-red-500">{t('results.loadError')}</p>
      ) : !data?.lectures.length ? (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t('interactive.noResults')}</div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {t('interactive.summary', { completed: data.summary.completed, total: data.summary.checkpoints, first: data.summary.first_try_correct })}
          </p>
          {data.lectures.map((l) => (
            <div key={l.lecture_id} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
              <p className="font-semibold text-foreground">{l.lecture_title}</p>
              {l.course_title && <p className="text-xs text-muted-foreground">{l.course_title}</p>}
              <ul className="mt-3 divide-y divide-border">
                {l.items.map((it) => {
                  const last = it.attempts[it.attempts.length - 1]
                  return (
                    <li key={it.checkpoint_id} className="flex items-center gap-3 py-2 text-sm">
                      <span className="w-12 flex-shrink-0 tabular-nums text-xs text-muted-foreground" dir="ltr">{fmt(it.at_seconds)}</span>
                      <span dir="auto" className="flex-1 truncate text-start">{it.question_text}</span>
                      <span className="text-xs text-muted-foreground">{t('interactive.attempts', { count: it.attempts.length })}</span>
                      {it.pending_review ? <Clock3 className="h-4 w-4 text-astral" aria-label={t('interactive.pendingReview')} />
                        : last?.is_correct ? <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-label={t('interactive.correct')} />
                          : <XCircle className="h-4 w-4 text-red-500" aria-label={t('interactive.wrong')} />}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
