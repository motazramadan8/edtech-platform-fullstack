/**
 * The pieces of the redesigned results page (ui_v2): the same content as components/results/ResultsShared.tsx
 * (which the parent dashboard keeps using), drawn with the kit and tokens only. No data calls here.
 */
import { CheckCircle, Clock, EyeOff, MessageSquareText, MinusCircle, StickyNote, TrendingDown, TrendingUp, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Card, Chip } from '@/components/kit'
import { uiLocale } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { AttemptAnswerRecord, FamilyNote, TopicAccuracy } from '@/types/api'

export function TeacherFeedbackV2({ text, by }: { text?: string | null; by?: string | null }) {
  const { t } = useTranslation()
  if (!text) return null
  return (
    <div className="rounded-2xl bg-ui-tint-accent px-4 py-3">
      <p className="m-0 mb-1 flex items-center gap-1.5 text-xs font-bold text-ui-accent-ink">
        <MessageSquareText aria-hidden="true" className="h-3.5 w-3.5" />
        {by ? t('results.feedbackFrom', { name: by }) : t('results.teacherFeedback')}
      </p>
      <p className="m-0 whitespace-pre-wrap text-sm leading-relaxed text-ui-ink" dir="auto">{text}</p>
    </div>
  )
}

const OUTCOME = {
  correct: { icon: CheckCircle, cls: 'text-ui-good', box: 'bg-ui-good-bg' },
  partial: { icon: MinusCircle, cls: 'text-ui-warn', box: 'bg-ui-warn-bg' },
  wrong: { icon: XCircle, cls: 'text-ui-bad', box: 'bg-ui-bad-bg' },
  pending: { icon: Clock, cls: 'text-ui-ink-muted', box: 'bg-ui-sunken' },
} as const

/** Every question of one attempt, with the same rules as AnswerReviewList (outcome, marks, hidden answers). */
export function AnswerReviewV2({ records }: { records: AttemptAnswerRecord[] }) {
  const { t } = useTranslation()
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {records.map((qa, idx) => {
        const manual = qa.type === 'SHORT_ANSWER' || qa.type === 'REWRITE'
        const outcome = qa.outcome ?? (qa.is_correct === null ? 'pending' : qa.is_correct ? 'correct' : 'wrong')
        const o = OUTCOME[outcome]
        return (
          <li key={qa.id} data-outcome={outcome} className="flex flex-col gap-3 rounded-2xl bg-ui-sunken p-4">
            <div className="flex items-start gap-2.5">
              <span className={cn('flex h-7 w-7 flex-none items-center justify-center rounded-lg', o.box, o.cls)}>
                <o.icon aria-hidden="true" className="h-4 w-4" />
              </span>
              <p className="m-0 min-w-0 flex-1 text-sm leading-relaxed text-ui-ink">
                <span className="me-1 text-xs font-bold text-ui-ink-muted">{t('results.qN', { n: idx + 1 })}</span>
                <span dir="auto">{qa.text}</span>
              </p>
              {qa.marks && (
                <span className="flex-none text-xs font-bold tabular-nums text-ui-ink" dir="ltr">
                  {outcome === 'pending' ? '—' : Number(qa.marks_awarded ?? 0)}/{Number(qa.marks)}
                </span>
              )}
            </div>

            {!manual && qa.choices.length > 0 && (
              <div className="flex flex-col gap-1.5 ps-9">
                {qa.choices.map((choice) => {
                  const selected = qa.selected_ids.includes(choice.id)
                  const correct = qa.correct_ids.includes(choice.id)
                  const cls = correct ? 'bg-ui-good-bg text-ui-good'
                    : selected ? (qa.answers_hidden ? 'bg-ui-tint-primary text-ui-ink' : 'bg-ui-bad-bg text-ui-bad')
                      : 'bg-ui-card shadow-ui-card text-ui-ink-soft'
                  return (
                    <div key={choice.id} className={cn('flex items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-medium', cls)}>
                      <span dir="auto">{choice.text}</span>
                      {selected && <span className="ms-auto text-[11px] opacity-90">{t('results.yourAnswer')}</span>}
                      {correct && !selected && <span className="ms-auto text-[11px] opacity-90">{t('results.correctAnswer')}</span>}
                    </div>
                  )
                })}
                {qa.selected_ids.length === 0 && <p className="m-0 text-xs italic text-ui-ink-muted">{t('results.noAnswer')}</p>}
              </div>
            )}

            {manual && (
              <div className="ps-9">
                <p className="m-0 mb-1 text-[11px] text-ui-ink-muted">{t('results.writtenAnswer')}</p>
                <p className="m-0 whitespace-pre-wrap rounded-xl bg-ui-card shadow-ui-card px-3 py-2 text-sm text-ui-ink" dir="auto">
                  {qa.text_answer || <span className="italic text-ui-ink-muted">{t('results.noAnswer')}</span>}
                </p>
                {qa.needs_review && <p className="m-0 mt-2 text-xs text-ui-warn">{t('results.notGradedYet')}</p>}
              </div>
            )}

            {qa.speaking?.evaluation && (
              <div className="ps-9">
                <div className="rounded-xl bg-ui-card shadow-ui-card px-3 py-2">
                  <p className="m-0 mb-0.5 text-[11px] font-bold text-ui-ink-muted">{t('results.aiEvaluation')}</p>
                  <p className="m-0 whitespace-pre-wrap text-xs text-ui-ink" dir="auto">{qa.speaking.evaluation}</p>
                </div>
              </div>
            )}

            {qa.feedback && (
              <div className="ps-9">
                <div className="rounded-xl bg-ui-tint-accent px-3 py-2">
                  <p className="m-0 mb-0.5 text-[11px] font-bold text-ui-accent-ink">{t('results.teacherComment')}</p>
                  <p className="m-0 whitespace-pre-wrap text-xs text-ui-ink" dir="auto">{qa.feedback}</p>
                </div>
              </div>
            )}
          </li>
        )
      })}
      {records.some((r) => r.answers_hidden) && (
        <li className="flex items-center gap-1.5 text-xs text-ui-ink-muted">
          <EyeOff aria-hidden="true" className="h-3.5 w-3.5" />{t('results.answersHidden')}
        </li>
      )}
    </ol>
  )
}

export function TeacherNotesV2({ notes, emptyText }: { notes: FamilyNote[]; emptyText: string }) {
  const { t, i18n } = useTranslation()
  if (!notes.length) return <p className="m-0 text-sm text-ui-ink-muted">{emptyText}</p>
  const ar = i18n.language === 'ar'
  return (
    <div className="flex flex-col gap-3">
      {notes.map((n) => {
        const cat = ar ? n.category_name_ar ?? n.category_name_en : n.category_name_en ?? n.category_name_ar
        return (
          <Card key={n.id} className="flex flex-col gap-2 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <StickyNote aria-hidden="true" className="h-4 w-4 text-ui-accent-ink" />
              {cat && <Chip tone="primary">{cat}</Chip>}
              <span className="text-xs text-ui-ink-muted">
                {n.author_name ? `${n.author_name} · ` : ''}
                {new Date(n.created_at).toLocaleDateString(uiLocale(), { year: 'numeric', month: 'short', day: 'numeric' })}
              </span>
            </div>
            <p className="m-0 whitespace-pre-wrap text-sm leading-relaxed text-ui-ink" dir="auto">{n.body}</p>
          </Card>
        )
      })}
      <p className="m-0 text-xs text-ui-ink-muted">{t('results.notesFromTeachers')}</p>
    </div>
  )
}

function TopicBars({ rows, tone }: { rows: TopicAccuracy[]; tone: 'good' | 'bad' }) {
  return (
    <div className="flex flex-col gap-3">
      {rows.map((r) => (
        <div key={r.topic} className="grid grid-cols-[minmax(0,1fr)_minmax(80px,1fr)_3rem] items-center gap-3">
          <span className="truncate text-sm text-ui-ink" title={r.topic}>{r.topic}</span>
          <div className="h-2 overflow-hidden rounded-full bg-ui-line" role="meter" aria-valuenow={Math.round(r.pct)}
            aria-valuemin={0} aria-valuemax={100} aria-label={r.topic}>
            <div className={cn('h-full rounded-full', tone === 'good' ? 'bg-ui-good' : 'bg-ui-bad')} style={{ width: `${Math.max(3, r.pct)}%` }} />
          </div>
          <span className="text-end text-xs font-bold tabular-nums text-ui-ink">{Math.round(r.pct)}%</span>
        </div>
      ))}
    </div>
  )
}

export function TopicsV2({ strengths, weaknesses }: { strengths: TopicAccuracy[]; weaknesses: TopicAccuracy[] }) {
  const { t } = useTranslation()
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="flex flex-col gap-3 p-5">
        <h3 className="m-0 flex items-center gap-2 text-[15px] font-bold text-ui-bad">
          <TrendingDown aria-hidden="true" className="h-4 w-4" />{t('results.needsWork')}
        </h3>
        {weaknesses.length ? <TopicBars rows={weaknesses} tone="bad" /> : <p className="m-0 text-sm text-ui-ink-muted">{t('results.noWeaknesses')}</p>}
      </Card>
      <Card className="flex flex-col gap-3 p-5">
        <h3 className="m-0 flex items-center gap-2 text-[15px] font-bold text-ui-good">
          <TrendingUp aria-hidden="true" className="h-4 w-4" />{t('results.strongTopics')}
        </h3>
        {strengths.length ? <TopicBars rows={strengths} tone="good" /> : <p className="m-0 text-sm text-ui-ink-muted">{t('results.notEnoughData')}</p>}
      </Card>
    </div>
  )
}
