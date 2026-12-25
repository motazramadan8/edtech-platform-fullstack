import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { BookOpen, CheckCircle2, ChevronLeft, ClipboardCheck, Clock, FileCheck2, Play, PlayCircle, TrendingUp } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Card, Chip, EmptyState, ProgressBar, Skeleton, StatTile, buttonClass } from '@/components/kit'
import { uiLocale } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useGetCoursesQuery } from '@/services/coursesApi'
import { useGetMyOverviewQuery, type HomeTodo, type StudentHomeOverview } from '@/services/resultsApi'
import type { FamilyAttempt, ParentCourseProgress } from '@/types/api'
import { CourseCardV2, CourseGrid } from './CourseCardV2'
import { marks, studyTime } from './homeFormat'
import { gradeKitTone } from './grade'
import { ReviewChip } from './shared'

/**
 * Student home of the redesign (ui_v2, docs/design/redesign.md §3.1, mockup "Main"). The same two calls as the
 * current home (Dashboard.tsx): /api/courses/ and /api/students/me/overview/. The overview's home fields (design
 * fix plan PR 8: first name, the lecture to continue, "المطلوب منك", average, study time this week) are drawn when
 * the API returns them; still out (§5): the weekly goal, and due dates in the to-do list (assessment rules, PR 7).
 * Search lives in the top bar (ShellV2).
 */
export function DashboardV2() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetCoursesQuery()
  const { data: me } = useGetMyOverviewQuery({ v: 2 })

  const courses = data?.results ?? []
  const progressById = new Map((me?.courses ?? []).map((p) => [p.course_id, p]))
  // "Continue": the course the API names (never one whose access ended). An older API names none: the one used last.
  const named = me?.continue_course_id
  const last = named !== undefined ? me?.courses.find((p) => p.course_id === named) : [...(me?.courses ?? [])]
    .filter((p) => p.last_accessed)
    .sort((a, b) => (b.last_accessed ?? '').localeCompare(a.last_accessed ?? ''))[0]
  const mine = courses.filter((c) => c.is_enrolled)
  const preview = (mine.length > 0 ? mine : courses).slice(0, 3)
  // The side column shows only real content: progress once there are lectures, results once there are some,
  // activity once there was any. With none of them the main column takes the full width (no empty half-page).
  const hasProgress = !!me && me.lectures_total > 0
  const hasResults = !!me?.latest_results?.length
  // this_week / last_week are absent while the student_tracking module is off: no activity card then
  const week = me?.this_week && me.last_week ? { thisWeek: me.this_week, lastWeek: me.last_week } : null
  const hasActivity = !!week && [...week.thisWeek, ...week.lastWeek].some((n) => n > 0)
  const todo = me?.todo ?? []
  const hasSide = hasProgress || hasResults || hasActivity || todo.length > 0

  return (
    <DashboardLayout>
      <div data-screen="home-v2" data-side={hasSide ? 'on' : 'off'}
        className={cn('grid gap-7', hasSide && 'xl:grid-cols-[minmax(0,1fr)_340px]')}>
        <div className="flex min-w-0 flex-col gap-8">
          <Hero last={last} me={me} />

          <section aria-labelledby="home-courses" className="flex flex-col gap-4">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="home-courses" className="m-0 font-ui-display text-[22px] font-bold text-ui-ink">
                {mine.length > 0 ? t('home.myCourses') : t('home.suggested')}
              </h2>
              <Link to="/courses" className="text-sm font-semibold text-ui-primary-ink hover:underline">{t('common.viewAll')}</Link>
            </div>
            {isLoading && (
              <CourseGrid className={hasSide ? undefined : 'xl:grid-cols-3'}>{[0, 1].map((i) => <Skeleton key={i} className="h-72 rounded-3xl" />)}</CourseGrid>
            )}
            {isError && <EmptyState icon={<BookOpen className="h-7 w-7" />} title={t('home.loadError')} />}
            {data && courses.length === 0 && (
              <EmptyState icon={<BookOpen className="h-7 w-7" />} title={t('courses.none')}
                action={<p className="m-0 text-sm text-ui-ink-muted">{t('home.followUs')}</p>} />
            )}
            {preview.length > 0 && (
              <CourseGrid className={hasSide ? undefined : 'xl:grid-cols-3'}>
                {preview.map((course) => (
                  <CourseCardV2 key={course.id} course={course} progress={progressById.get(course.id)}
                    active={last?.course_id === course.id} />
                ))}
              </CourseGrid>
            )}
          </section>

          {me && (
            <section aria-labelledby="home-stats" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <h2 id="home-stats" className="sr-only">{t('home.stats')}</h2>
              {/* the board's row: lessons, study time, average (a stat the API leaves out is hidden, §5) */}
              <StatTile icon={<PlayCircle className="h-[22px] w-[22px]" />} value={me.lectures_watched} label={t('home.lessonsOpened')} />
              {me.study_minutes_week !== undefined && (
                <StatTile tone="accent" icon={<Clock className="h-[22px] w-[22px]" />} value={(({ key, count }) => t(key, { count }))(studyTime(me.study_minutes_week))} label={t('home.studyTime')} />
              )}
              {me.avg_pct !== undefined && me.avg_pct !== null && (
                <StatTile tone="good" icon={<TrendingUp className="h-[22px] w-[22px]" />} value={<span dir="ltr">{Math.round(me.avg_pct)}%</span>} label={t('home.average')} />
              )}
            </section>
          )}
        </div>

        {me && hasSide && (
          <aside className="flex min-w-0 flex-col gap-7">
            {todo.length > 0 && <Todo items={todo} />}
            {hasResults && <LatestResults results={me.latest_results ?? []} pending={me.pending_reviews ?? 0} />}
            {hasProgress && (
              <Card className="flex flex-col gap-3 p-[22px]">
                <h2 className="m-0 font-ui-display text-[19px] font-bold">{t('home.progress')}</h2>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm text-ui-ink-soft">
                    {t('home.lecturesOf', { watched: me.lectures_watched, total: me.lectures_total })}
                  </span>
                  <b className="font-ui-display text-[22px] tabular-nums">{Math.round(me.completion_pct)}%</b>
                </div>
                <ProgressBar value={me.completion_pct} label={t('home.lessonsOpened')} />
                {/* lessons done: watched or marked "خلّصت الدرس" (§24); an older API leaves the count out */}
                {me.lessons_completed !== undefined && (
                  <span data-lessons-done className="flex items-center gap-1.5 text-[13px] text-ui-ink-soft">
                    <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-ui-good" />
                    {t('home.lessonsDone', { count: me.lessons_completed })}
                  </span>
                )}
              </Card>
            )}
            {hasActivity && week && <Activity thisWeek={week.thisWeek} lastWeek={week.lastWeek} />}
          </aside>
        )}
      </div>
    </DashboardLayout>
  )
}

function Hero({ last, me }: { last?: ParentCourseProgress; me?: StudentHomeOverview }) {
  const { t } = useTranslation()
  const name = me?.first_name?.trim()
  const lecture = me?.continue_lecture ?? null
  const today = new Date().toLocaleDateString(uiLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
  const pct = last && last.total_lectures > 0 ? Math.round(last.completion_pct) : null
  return (
    <Card variant="hero" className="flex flex-col gap-3 px-7 py-8 md:px-10 md:py-9">
      <span aria-hidden="true" className="pointer-events-none absolute -top-24 -end-16 h-64 w-64 rounded-full bg-ui-accent/30" />
      <span aria-hidden="true" className="pointer-events-none absolute -bottom-16 end-44 h-36 w-36 rounded-full border-[22px] border-ui-on-primary/10" />
      <span className="relative text-sm opacity-80">{today}</span>
      <h1 className="relative m-0 font-ui-display text-[26px] font-bold leading-snug md:text-[32px]">
        {name ? t(last || lecture ? 'home.hello' : 'home.helloNew', { name }) : last || lecture ? t('home.pickUp') : t('home.welcome')}
      </h1>
      {last && (
        <div className="relative flex max-w-[360px] flex-col gap-2">
          <p className="m-0 text-base opacity-90" dir="auto">{last.title}</p>
          {pct !== null && (
            <>
              <ProgressBar value={pct} label={t('home.lessonsOpened')} tone="accent" className="bg-ui-on-primary/20" />
              <span className="text-[13px] opacity-80">
                {t('course.openedOf', { watched: last.lectures_watched, total: last.total_lectures })}
              </span>
            </>
          )}
        </div>
      )}
      {/* the lecture opened last, when the API names one; else its course; else the catalogue */}
      <Link
        data-continue={lecture ? 'lecture' : last ? 'course' : 'browse'}
        to={lecture ? `/courses/${lecture.course_id}/lectures/${lecture.lecture_id}` : last ? `/courses/${last.course_id}` : '/courses'}
        className={buttonClass('accent', 'relative mt-2 max-w-full self-start')}
      >
        {lecture || last ? <Play aria-hidden="true" className="h-4 w-4 flex-none fill-current" /> : <BookOpen aria-hidden="true" className="h-4 w-4" />}
        <span className="truncate" dir="auto">
          {lecture ? t('home.continueLesson', { title: lecture.title }) : last ? t('home.continue') : t('home.browse')}
        </span>
      </Link>
    </Card>
  )
}

function LatestResults({ results, pending }: { results: FamilyAttempt[]; pending: number }) {
  const { t } = useTranslation()
  if (!results.length) return null
  return (
    <Card className="flex flex-col gap-4 p-[22px]">
      <h2 className="m-0 flex items-center gap-2 font-ui-display text-[19px] font-bold">
        <ClipboardCheck aria-hidden="true" className="h-5 w-5 text-ui-primary-ink" />{t('home.latestResults')}
      </h2>
      {pending > 0 && <p className="m-0 text-[13px] text-ui-warn">{t('home.pendingGrading', { count: pending })}</p>}
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {results.map((r) => (
          <li key={r.id}>
            <Link to="/results" className="-mx-2 flex items-center justify-between gap-3 rounded-xl px-2 py-2 hover:bg-ui-sunken">
              <span className="flex min-w-0 flex-col gap-1">
                <span className="truncate text-[14.5px] font-semibold" dir="auto">{r.title}</span>
                <span><ReviewChip status={r.review_status} pending={r.pending_count} byAi={r.graded_by_ai} /></span>
                {r.teacher_feedback && <span className="line-clamp-1 text-[12.5px] text-ui-ink-muted" dir="auto">{r.teacher_feedback}</span>}
              </span>
              <Chip tone={gradeKitTone(r.grade_pct)} className="flex-none text-sm tabular-nums">
                <span dir="ltr">{marks(r)}</span>
              </Chip>
            </Link>
          </li>
        ))}
      </ul>
      <Link to="/results" className="border-t border-ui-line pt-3 text-center text-sm font-semibold text-ui-primary-ink hover:underline">
        {t('home.allResults')}
      </Link>
    </Card>
  )
}

/** "المطلوب منك": exams and quizzes of open courses not attempted yet (due dates arrive with plan PR 7). */
function Todo({ items }: { items: HomeTodo[] }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="home-todo" data-home-todo className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="home-todo" className="m-0 font-ui-display text-[22px] font-bold text-ui-ink">{t('home.todo')}</h2>
        <Link to="/results#results-all" className="text-sm font-semibold text-ui-primary-ink hover:underline">{t('home.todoAll')}</Link>
      </div>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map((a) => (
          <li key={a.assessment_id}>
            <Link to={`/courses/${a.course_id}/assessments/${a.assessment_id}`}
              className="flex items-center gap-3 rounded-[22px] bg-ui-card p-4 shadow-ui-card transition-colors hover:bg-ui-sunken">
              <span aria-hidden="true" className="flex h-12 w-12 flex-none items-center justify-center rounded-2xl bg-ui-tint-primary text-ui-primary-ink">
                <FileCheck2 className="h-5 w-5" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[15px] font-semibold text-ui-ink" dir="auto">{a.title}</span>
                <span className="truncate text-[13px] text-ui-ink-muted">
                  {t(`assessment.type.${a.type}`)} · {t('home.todoQuestions', { count: a.questions })}
                </span>
              </span>
              <ChevronLeft aria-hidden="true" className="h-4 w-4 flex-none text-ui-ink-muted ltr:rotate-180" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

function Activity({ thisWeek, lastWeek }: { thisWeek: number[]; lastWeek: number[] }) {
  const { t } = useTranslation()
  const hasData = [...thisWeek, ...lastWeek].some((n) => n > 0)
  const maxVal = Math.max(...thisWeek, ...lastWeek, 1)
  const h = (n: number) => `${n === 0 ? 4 : (n / maxVal) * 100}%`
  return (
    <Card className="flex flex-col gap-4 p-[22px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 font-ui-display text-[19px] font-bold">{t('home.activity')}</h2>
        <div className="flex items-center gap-3 text-xs text-ui-ink-muted">
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-ui-primary-ink" />{t('home.thisWeek')}</span>
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-ui-accent-ink" />{t('home.lastWeek')}</span>
        </div>
      </div>
      <div className="flex h-24 items-end justify-between gap-1.5">
        {DAYS.map((d, i) => {
          const day = t(`days.${d}`)
          return (
            <div key={d} className="flex h-full flex-1 flex-col items-center gap-1"
              title={t('home.dayTooltip', { day, thisWeek: thisWeek[i] ?? 0, lastWeek: lastWeek[i] ?? 0 })}>
              <div className="flex w-full flex-1 items-end gap-0.5">
                <div className="flex-1 rounded-t-sm bg-ui-primary-ink" style={{ height: h(thisWeek[i] ?? 0) }} />
                <div className="flex-1 rounded-t-sm bg-ui-accent-ink" style={{ height: h(lastWeek[i] ?? 0) }} />
              </div>
              <span className="text-[10px] leading-none text-ui-ink-muted">{day}</span>
            </div>
          )
        })}
      </div>
      <p className="m-0 text-center text-xs text-ui-ink-muted">{hasData ? t('home.activityHint') : t('home.activityEmpty')}</p>
    </Card>
  )
}
