import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ClipboardCheck, Clock, StickyNote, Timer, Trophy, TrendingUp } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { DetailsHidden } from '@/components/results/DetailsHidden'
import { FeatureGate } from '@/components/FeatureGate'
import { useFeatureState } from '@/lib/features'
import { Button, Card, Chip, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/kit'
import { uiLocale } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useGetMyNotesQuery, useGetMyResultQuery, useGetMyResultsQuery } from '@/services/resultsApi'
import type { FamilyAttempt } from '@/types/api'
import { gradeKitTone } from './grade'
import { InteractiveResultsV2 } from './InteractiveResultsV2'
import { AnswerReviewV2, TeacherFeedbackV2, TeacherNotesV2, TopicsV2 } from './ResultsPartsV2'
import { ReviewChip } from './shared'

/**
 * /results in the redesign (ui_v2, docs/design/redesign.md §3.1, mockup "Main": results card and stat tiles).
 * The same calls as the current ResultsPage: the results page by page, page 1 again for the overview (cached),
 * the shared notes, one attempt's detail only when it is opened, and the interactive-question results inside
 * the same `FeatureGate feature="interactive_questions"`. A stat with no value (no average yet) is hidden (§5).
 */
export function ResultsPageV2() {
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
  // the nav's exams entry opens /results#results-all: bring that list into view once it is drawn
  const { hash } = useLocation()
  const ready = !isLoading
  useEffect(() => {
    if (!ready || !hash) return
    document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: 'start' })
  }, [ready, hash])
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? null : `${Math.round(v)}%`)

  return (
    <DashboardLayout>
      <div data-screen="results-v2" className="flex flex-col gap-8">
        <PageHeader title={t('results.title')} meta={<span>{t('results.subtitle')}</span>} />

        {isLoading ? (
          <div aria-busy="true" className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-[22px]" />)}</div>
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 rounded-3xl" />)}
          </div>
        ) : isError ? (
          <EmptyState icon={<ClipboardCheck className="h-7 w-7" />} title={t('results.loadError')} />
        ) : (
          <>
            {exams && <>
            {overview && (
              <section aria-labelledby="results-stats" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <h2 id="results-stats" className="sr-only">{t('results.title')}</h2>
                <StatTile icon={<ClipboardCheck className="h-[22px] w-[22px]" />} value={overview.total_attempts} label={t('results.examsTaken')} />
                <StatTile tone="accent" icon={<TrendingUp className="h-[22px] w-[22px]" />} value={pct(overview.avg_pct)} label={t('results.average')} />
                <StatTile tone="good" icon={<Trophy className="h-[22px] w-[22px]" />} value={pct(overview.best_pct)} label={t('results.best')} />
                <StatTile tone="warn" icon={<Clock className="h-[22px] w-[22px]" />} value={overview.pending_reviews} label={t('results.waitingStat')} />
              </section>
            )}

            {overview && (overview.strengths.length > 0 || overview.weaknesses.length > 0) && (
              <section aria-labelledby="results-topics" className="flex flex-col gap-4">
                <h2 id="results-topics" className="m-0 font-ui-display text-[22px] font-bold text-ui-ink">{t('results.yourTopics')}</h2>
                <TopicsV2 strengths={overview.strengths} weaknesses={overview.weaknesses} />
              </section>
            )}

            <section id="results-all" aria-labelledby="results-all-title" className="flex scroll-mt-6 flex-col gap-4">
              <h2 id="results-all-title" className="m-0 font-ui-display text-[22px] font-bold text-ui-ink">{t('results.allResults')}</h2>
              {!data?.results.length ? (
                <EmptyState icon={<ClipboardCheck className="h-7 w-7" />} title={t('results.noResults')} />
              ) : (
                <div className="flex flex-col gap-3">{data.results.map((a) => <AttemptCard key={a.id} a={a} />)}</div>
              )}
              {totalPages > 1 && (
                <nav aria-label={t('results.allResults')} className="flex items-center justify-center gap-3 text-sm">
                  <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('results.prev')}</Button>
                  <span className="text-ui-ink-soft">{t('results.pageOf', { page, total: totalPages })}</span>
                  <Button variant="outline" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>{t('results.next')}</Button>
                </nav>
              )}
            </section>
            </>}

            <FeatureGate feature="interactive_questions"><InteractiveResultsV2 /></FeatureGate>

            <section aria-labelledby="results-notes" className="flex flex-col gap-4">
              <h2 id="results-notes" className="m-0 flex items-center gap-2 font-ui-display text-[22px] font-bold text-ui-ink">
                <StickyNote aria-hidden="true" className="h-5 w-5 text-ui-accent-ink" />{t('results.teacherNotes')}
              </h2>
              <TeacherNotesV2 notes={notes?.results ?? []} emptyText={t('results.noNotes')} />
            </section>
          </>
        )}
      </div>
    </DashboardLayout>
  )
}

function AttemptDetail({ id }: { id: number }) {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetMyResultQuery(id)
  if (isLoading) return <div className="p-5"><Skeleton className="h-20" /></div>
  if (isError || !data) return <p className="m-0 p-5 text-sm text-ui-bad">{t('results.loadError')}</p>
  return (
    <div className="flex flex-col gap-4 border-t border-ui-line p-5">
      {data.details_hidden && <DetailsHidden openAt={data.details_open_at} className="text-ui-ink-soft" />}
      <TeacherFeedbackV2 text={data.teacher_feedback} by={data.reviewed_by} />
      <AnswerReviewV2 records={data.records} />
    </div>
  )
}

function AttemptCard({ a }: { a: FamilyAttempt }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const isExam = a.type === 'EXAM'
  const pending = a.review_status === 'PENDING'
  return (
    <Card variant={pending ? 'active' : 'plain'} className="overflow-hidden" data-attempt={a.id}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-4 p-5 text-start transition-colors hover:bg-ui-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-primary-ink">
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex flex-wrap items-center gap-2">
            <Chip tone={isExam ? 'accent' : 'primary'}>{isExam ? t('results.exam') : t('results.quiz')}</Chip>
            <ReviewChip status={a.review_status} pending={a.pending_count} byAi={a.graded_by_ai} />
          </span>
          <span className="truncate text-[15.5px] font-bold text-ui-ink" dir="auto">{a.title}</span>
          <span className="flex flex-wrap items-center gap-3 text-[13px] text-ui-ink-muted">
            {a.course_title && <span dir="auto">{a.course_title}</span>}
            <span>{new Date(a.submitted_at).toLocaleString(uiLocale(), { dateStyle: 'medium', timeStyle: 'short' })}</span>
            {a.duration_seconds > 0 && (
              <span className="flex items-center gap-1"><Timer aria-hidden="true" className="h-3.5 w-3.5" />{t('results.minutes', { n: Math.round(a.duration_seconds / 60) })}</span>
            )}
          </span>
          {a.teacher_feedback && !open && (
            <span className="line-clamp-1 text-[13px] text-ui-accent-ink" dir="auto">{a.teacher_feedback}</span>
          )}
        </span>
        <span className="flex flex-none flex-col items-end gap-1">
          <Chip tone={gradeKitTone(a.grade_pct)} className="text-base tabular-nums"><span dir="ltr">{Math.round(a.grade_pct)}%</span></Chip>
          {a.total_marks && <span className="text-xs tabular-nums text-ui-ink-muted" dir="ltr">{Number(a.marks_awarded)}/{Number(a.total_marks)}</span>}
          <span className="inline-flex items-center gap-1 text-xs text-ui-ink-muted">
            <ChevronDown aria-hidden="true" className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
            {open ? t('results.hide') : t('results.details')}
          </span>
        </span>
      </button>
      {open && <AttemptDetail id={a.id} />}
    </Card>
  )
}
