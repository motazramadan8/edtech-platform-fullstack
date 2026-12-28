import { DetailsHidden } from '@/components/results/DetailsHidden'
import { useState } from 'react'
import { ChevronDown, ChevronUp, ClipboardCheck, Loader2, StickyNote, Timer } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import {
  AnswerReviewList, ReviewStatusBadge, StrengthsWeaknesses, TeacherFeedback, TeacherNotesList, 
} from '@/components/results/ResultsShared'
import { gradeTone } from '@/lib/grades'
import { useGetMyNotesQuery, useGetMyResultQuery, useGetMyResultsQuery } from '@/services/resultsApi'
import { uiLocale } from '@/lib/format'
import type { FamilyAttempt } from '@/types/api'
import { FeatureGate } from '@/components/FeatureGate'
import { useFeatureState } from '@/lib/features'
import { InteractiveResultsSection } from '@/components/interactive/InteractiveResultsSection'
import { useUiVersion } from '@/lib/uiVersion'
import { ResultsPageV2 } from './v2/ResultsPageV2'

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold text-foreground mt-1 tabular-nums">{value}</p>
    </div>
  )
}

function AttemptDetail({ id }: { id: number }) {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetMyResultQuery(id)
  if (isLoading) return <div className="p-4 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-astral" /></div>
  if (isError || !data) return <p className="p-4 text-sm text-red-500">{t('results.loadError')}</p>
  return (
    <div className="border-t border-border p-4 space-y-4 bg-background/40">
      {data.details_hidden && <DetailsHidden openAt={data.details_open_at} className="text-muted-foreground" />}
      <TeacherFeedback text={data.teacher_feedback} by={data.reviewed_by} />
      <AnswerReviewList records={data.records} />
    </div>
  )
}

function AttemptRow({ a }: { a: FamilyAttempt }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const isExam = a.type === 'EXAM'
  return (
    <div className={`rounded-2xl border bg-card shadow-sm overflow-hidden ${a.review_status === 'PENDING' ? 'border-gold/40' : 'border-border'}`}>
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="w-full flex items-center gap-4 p-4 text-start hover:bg-accent/40 transition-colors cursor-pointer">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${isExam ? 'bg-gold/15 text-gold' : 'bg-astral/15 text-astral'}`}>
              {isExam ? t('results.exam') : t('results.quiz')}
            </span>
            <span className="text-sm font-bold text-foreground truncate" dir="auto">{a.title}</span>
            <ReviewStatusBadge status={a.review_status} pending={a.pending_count} byAi={a.graded_by_ai} />
          </div>
          <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
            {a.course_title && <span dir="auto">{a.course_title}</span>}
            <span>{new Date(a.submitted_at).toLocaleString(uiLocale(), { dateStyle: 'medium', timeStyle: 'short' })}</span>
            {a.duration_seconds > 0 && <span className="flex items-center gap-1"><Timer className="w-3 h-3" />{t('results.minutes', { n: Math.round(a.duration_seconds / 60) })}</span>}
          </div>
          {a.teacher_feedback && !open && (
            <p className="text-xs text-gold mt-1.5 line-clamp-1" dir="auto">💬 {a.teacher_feedback}</p>
          )}
        </div>
        <div className="text-end flex-shrink-0">
          <p className={`text-xl font-bold tabular-nums ${gradeTone(a.grade_pct)}`}>{Math.round(a.grade_pct)}%</p>
          {a.total_marks && <p className="text-xs text-muted-foreground tabular-nums" dir="ltr">{Number(a.marks_awarded)}/{Number(a.total_marks)}</p>}
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground mt-1">
            {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {open ? t('results.hide') : t('results.details')}
          </span>
        </div>
      </button>
      {open && <AttemptDetail id={a.id} />}
    </div>
  )
}

function ResultsPageV1() {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  // The exam part needs `exams`; interactive results and teacher notes are not exam data and always show.
  const examsState = useFeatureState('exams')
  const exams = examsState === 'on'
  const { data, isLoading: examsLoading, isError } = useGetMyResultsQuery({ page }, { skip: !exams })
  const isLoading = examsLoading || examsState === 'loading'
  const { data: notes } = useGetMyNotesQuery({ page: 1 })
  const { data: first } = useGetMyResultsQuery({ page: 1 }, { skip: !exams }) // the overview comes with page 1 (cached)
  const overview = first?.overview
  const totalPages = data?.total_pages ?? 1

  return (
    <DashboardLayout>
      <div className="max-w-5xl mx-auto space-y-6">
        <header>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><ClipboardCheck className="w-6 h-6 text-gold" /> {t('results.title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('results.subtitle')}</p>
        </header>

        {isLoading ? (
          <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-astral" /></div>
        ) : isError ? (
          <p className="text-sm text-red-500">{t('results.loadError')}</p>
        ) : (
          <>
            {exams && <>
            {overview && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Stat label={t('results.examsTaken')} value={overview.total_attempts} />
                <Stat label={t('results.average')} value={overview.avg_pct === null ? '—' : `${Math.round(overview.avg_pct)}%`} />
                <Stat label={t('results.best')} value={overview.best_pct === null ? '—' : `${Math.round(overview.best_pct)}%`} />
                <Stat label={t('results.waitingStat')} value={overview.pending_reviews} />
              </div>
            )}

            {overview && (overview.strengths.length > 0 || overview.weaknesses.length > 0) && (
              <section>
                <h2 className="text-sm font-bold text-foreground mb-3">{t('results.yourTopics')}</h2>
                <StrengthsWeaknesses strengths={overview.strengths} weaknesses={overview.weaknesses} />
              </section>
            )}

            <section>
              <h2 className="text-sm font-bold text-foreground mb-3">{t('results.allResults')}</h2>
              {!data?.results.length ? (
                <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">{t('results.noResults')}</div>
              ) : (
                <div className="space-y-3">{data.results.map((a) => <AttemptRow key={a.id} a={a} />)}</div>
              )}
              {totalPages > 1 && (
                <div className="flex items-center justify-center gap-3 mt-4 text-sm">
                  <button className="px-3 py-1.5 rounded-lg bg-accent disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('results.prev')}</button>
                  <span className="text-muted-foreground">{t('results.pageOf', { page, total: totalPages })}</span>
                  <button className="px-3 py-1.5 rounded-lg bg-accent disabled:opacity-40" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>{t('results.next')}</button>
                </div>
              )}
            </section>
            </>}

            <FeatureGate feature="interactive_questions"><InteractiveResultsSection /></FeatureGate>

            <section>
              <h2 className="text-sm font-bold text-foreground mb-3 flex items-center gap-2"><StickyNote className="w-4 h-4 text-gold" /> {t('results.teacherNotes')}</h2>
              <TeacherNotesList notes={notes?.results ?? []} emptyText={t('results.noNotes')} />
            </section>
          </>
        )}
      </div>
    </DashboardLayout>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function ResultsPage() {
  return useUiVersion() === 'v2' ? <ResultsPageV2 /> : <ResultsPageV1 />
}
