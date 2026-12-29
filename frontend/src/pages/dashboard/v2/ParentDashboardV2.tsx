import { DetailsHidden } from '@/components/results/DetailsHidden'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertCircle, BadgeCheck, BarChart2, BookOpen, CheckCircle2, ChevronDown, Clock, FileText, MapPin, Phone, Play,
  School, Timer, User, XCircle,
} from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Card, Chip, EmptyState, IconBox, PageHeader, ProgressBar, Skeleton, StatTile } from '@/components/kit'
import { uiLocale } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useGetParentDashboardQuery } from '@/services/parentApi'
import type { HourActivity, ParentAssessmentScore, ParentCourseProgress, StudentAnalytics, WeeklyActivity } from '@/types/api'
import { formatHour, formatRelativeTime, formatWatchTime } from '../parentFormat'
import { gradeKitTone } from './grade'
import { AnswerReviewV2, TeacherFeedbackV2, TeacherNotesV2, TopicsV2 } from './ResultsPartsV2'
import { ReviewChip } from './shared'

/**
 * /parent-dashboard in the redesign (ui_v2, docs/design/redesign.md §3.1: the Main layout). The same single call
 * as the current ParentDashboard (useGetParentDashboardQuery) and the same blocks, each shown under the same
 * condition; the route keeps its FlagRoute parent_dashboard + ParentGuard. A stat with no value (no average
 * session yet) is hidden instead of shown as a dash (§5).
 */
export function ParentDashboardV2() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetParentDashboardQuery()
  const [selectedIdx, setSelectedIdx] = useState(0)
  const student = data?.students[selectedIdx]

  return (
    <DashboardLayout>
      <div data-screen="parent-v2" className="flex flex-col gap-8">
        <PageHeader title={t('parent.title')} meta={<span>{t('parent.subtitle')}</span>} />

        {isLoading && (
          <div aria-busy="true" className="flex flex-col gap-4">
            <Skeleton className="h-28 rounded-3xl" />
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-[22px]" />)}</div>
            <Skeleton className="h-40 rounded-3xl" />
          </div>
        )}

        {isError && (
          <EmptyState icon={<AlertCircle className="h-7 w-7" />} title={t('parent.loadError')}
            action={<p className="m-0 text-sm text-ui-ink-soft">{t('common.tryRefresh')}</p>} />
        )}

        {data && data.students.length === 0 && (
          <EmptyState icon={<User className="h-7 w-7" />} title={t('parent.noStudents')}
            action={<p className="m-0 text-sm text-ui-ink-soft">{t('parent.noStudentsHint')}</p>} />
        )}

        {data && data.students.length > 0 && (
          <>
            {data.students.length > 1 && (
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('nav.parent')}>
                {data.students.map((s, i) => (
                  <button key={s.student.id} type="button" onClick={() => setSelectedIdx(i)} aria-pressed={i === selectedIdx}
                    className={cn(
                      'min-h-11 cursor-pointer rounded-2xl px-4 text-sm font-semibold transition-colors',
                      i === selectedIdx ? 'bg-ui-primary text-ui-on-primary' : 'bg-ui-card shadow-ui-card text-ui-ink-soft hover:bg-ui-tint-primary hover:text-ui-primary-ink',
                    )}>
                    {s.student.name.split(' ').slice(0, 2).join(' ')}
                  </button>
                ))}
              </div>
            )}

            {student && <StudentView student={student} />}
          </>
        )}
      </div>
    </DashboardLayout>
  )
}

function StudentView({ student }: { student: StudentAnalytics }) {
  const { t } = useTranslation()
  const icon = 'h-[22px] w-[22px]'
  const noActivity = !student.total_sessions && student.courses_count === 0 && !student.assessment_scores?.length
  return (
    <>
      <StudentCard info={student.student} />

      <section aria-labelledby="parent-stats" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <h2 id="parent-stats" className="sr-only">{t('parent.title')}</h2>
        <StatTile icon={<Clock className={icon} />} label={t('parent.lastLogin')}
          value={student.last_login ? formatRelativeTime(student.last_login) : t('parent.never')} />
        {student.total_sessions !== undefined && (
          <StatTile icon={<BarChart2 className={icon} />} label={t('parent.stat.sessions')} value={student.total_sessions} />
        )}
        <StatTile tone="accent" icon={<BookOpen className={icon} />} label={t('parent.stat.courses')} value={student.courses_count} />
        {student.total_watch_time_minutes !== undefined && (
          <StatTile tone="accent" icon={<Timer className={icon} />} label={t('parent.stat.watch')} value={formatWatchTime(student.total_watch_time_minutes)} />
        )}
        <StatTile tone="good" icon={<CheckCircle2 className={icon} />} label={t('parent.stat.watched')} value={student.lectures_watched} />
        <StatTile tone="warn" icon={<XCircle className={icon} />} label={t('parent.stat.unwatched')} value={student.lectures_not_watched} />
        <StatTile icon={<Play className={icon} />} label={t('parent.stat.totalLectures')} value={student.lectures_total} />
        {student.avg_session_duration_minutes !== undefined && (
          <StatTile icon={<Timer className={icon} />} label={t('parent.stat.avgSession')}
            value={student.avg_session_duration_minutes > 0 ? t('common.minAbbr', { n: student.avg_session_duration_minutes }) : null} />
        )}
      </section>

      {student.lectures_total > 0 && (
        <LectureProgress watched={student.lectures_watched} total={student.lectures_total} notWatched={student.lectures_not_watched} />
      )}

      {student.course_progress.length > 0 && (
        <section aria-labelledby="parent-courses" className="flex flex-col gap-4">
          <SectionTitle id="parent-courses">{t('parent.courseProgress')}</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {student.course_progress.map((c) => <CourseProgress key={c.course_id} course={c} />)}
          </div>
        </section>
      )}

      {student.weekly_activity && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Weekly data={student.weekly_activity} />
          {student.activity_by_hour?.some((d) => d.event_count > 0) && <Hourly data={student.activity_by_hour} />}
        </div>
      )}

      {student.results_overview && (student.results_overview.strengths.length > 0 || student.results_overview.weaknesses.length > 0) && (
        <section aria-labelledby="parent-topics" className="flex flex-col gap-4">
          <SectionTitle id="parent-topics">{t('parent.topics')}</SectionTitle>
          <TopicsV2 strengths={student.results_overview.strengths} weaknesses={student.results_overview.weaknesses} />
        </section>
      )}

      <section aria-labelledby="parent-notes" className="flex flex-col gap-4">
        <SectionTitle id="parent-notes">{t('parent.teacherNotes')}</SectionTitle>
        <TeacherNotesV2 notes={student.teacher_notes ?? []} emptyText={t('parent.noTeacherNotes')} />
      </section>

      {student.assessment_scores && (
        <section aria-labelledby="parent-results" className="flex flex-col gap-4">
          <SectionTitle id="parent-results">{t('parent.results')}</SectionTitle>
          <Assessments scores={student.assessment_scores} />
        </section>
      )}

      {noActivity && (
        <EmptyState icon={<BarChart2 className="h-7 w-7" />} title={t('parent.noActivity')}
          action={<p className="m-0 text-sm text-ui-ink-soft">{t('parent.noActivityHint')}</p>} />
      )}
    </>
  )
}

function SectionTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return <h2 id={id} className="m-0 font-ui-display text-[22px] font-bold text-ui-ink">{children}</h2>
}

function StudentCard({ info }: { info: StudentAnalytics['student'] }) {
  const { t } = useTranslation()
  const meta = [
    { Icon: School, text: info.grade }, { Icon: BookOpen, text: info.school }, { Icon: MapPin, text: info.governorate },
  ]
  return (
    <Card variant="hero" className="flex flex-wrap items-center gap-5 p-6" data-student={info.id}>
      <span aria-hidden="true" className="flex h-16 w-16 flex-none items-center justify-center rounded-3xl bg-ui-card shadow-ui-card text-ui-primary-ink">
        <User className="h-8 w-8" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="m-0 font-ui-display text-2xl font-bold">{info.name}</h2>
          {info.is_approved
            ? <Chip tone="good"><BadgeCheck aria-hidden="true" className="h-3.5 w-3.5" />{t('parent.approved')}</Chip>
            : <Chip tone="warn"><AlertCircle aria-hidden="true" className="h-3.5 w-3.5" />{t('parent.waiting')}</Chip>}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm opacity-90">
          {meta.map(({ Icon, text }, i) => (
            <span key={i} className="flex items-center gap-1.5"><Icon aria-hidden="true" className="h-4 w-4" />{text}</span>
          ))}
          <span className="flex items-center gap-1.5" dir="ltr"><Phone aria-hidden="true" className="h-4 w-4" />{info.phone}</span>
        </div>
      </div>
    </Card>
  )
}

function LectureProgress({ watched, total, notWatched }: { watched: number; total: number; notWatched: number }) {
  const { t } = useTranslation()
  const pct = total > 0 ? Math.round((watched / total) * 100) : 0
  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 flex items-center gap-2 text-base font-bold text-ui-ink">
          <Play aria-hidden="true" className="h-5 w-5 text-ui-accent-ink" />{t('parent.lectureProgress')}
        </h2>
        <span className="font-ui-display text-2xl font-bold tabular-nums text-ui-primary-ink" dir="ltr">{pct}%</span>
      </div>
      <ProgressBar value={watched} max={total} label={t('parent.lectureProgress')} className="h-3" />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-ui-ink-soft">
        <span className="flex items-center gap-1.5"><CheckCircle2 aria-hidden="true" className="h-4 w-4 text-ui-good" />{t('parent.watched')} <b className="text-ui-ink">{watched}</b></span>
        <span className="flex items-center gap-1.5"><XCircle aria-hidden="true" className="h-4 w-4 text-ui-bad" />{t('parent.notWatched')} <b className="text-ui-ink">{notWatched}</b></span>
        <span className="ms-auto">{t('parent.totalLabel')} <b className="text-ui-ink">{total}</b></span>
      </div>
    </Card>
  )
}

function CourseProgress({ course }: { course: ParentCourseProgress }) {
  const { t } = useTranslation()
  const pct = Math.round(course.completion_pct)
  return (
    <Card className="flex flex-col gap-4 p-5" data-course-progress={course.course_id}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 line-clamp-2 text-[15.5px] font-bold text-ui-ink" dir="auto">{course.title}</p>
          {course.last_accessed && (
            <p className="m-0 mt-1 text-[13px] text-ui-ink-muted">{t('parent.lastVisit', { when: formatRelativeTime(course.last_accessed) })}</p>
          )}
        </div>
        <span className="font-ui-display text-lg font-bold tabular-nums text-ui-primary-ink" dir="ltr">{pct}%</span>
      </div>
      <ProgressBar value={course.completion_pct} label={t('parent.courseProgress')} />
      {/* lessons done (watched or marked by the student, §24) and visits (student_tracking) when the API sends them */}
      <dl className={cn('m-0 grid gap-2 text-center',
        ['grid-cols-2', 'grid-cols-3', 'grid-cols-4'][(course.lessons_completed !== undefined ? 1 : 0) + (course.visit_count !== undefined ? 1 : 0)])}>
        {[
          [t('parent.watchedShort'), course.lectures_watched],
          ...(course.lessons_completed !== undefined ? [[t('parent.doneShort'), course.lessons_completed]] : []),
          [t('parent.totalShort'), course.total_lectures],
          ...(course.visit_count !== undefined ? [[t('parent.visits'), course.visit_count]] : []),
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-2xl bg-ui-sunken px-2 py-2.5">
            <dd className="m-0 text-base font-bold tabular-nums text-ui-ink">{value}</dd>
            <dt className="text-[11px] text-ui-ink-muted">{label}</dt>
          </div>
        ))}
      </dl>
      {course.watch_time_minutes !== undefined && course.watch_time_minutes > 0 && (
        <p className="m-0 flex items-center gap-1.5 text-[13px] text-ui-ink-soft">
          <Timer aria-hidden="true" className="h-3.5 w-3.5" />{t('parent.watchTime', { time: formatWatchTime(course.watch_time_minutes) })}
        </p>
      )}
    </Card>
  )
}

function Weekly({ data }: { data: WeeklyActivity[] }) {
  const { t } = useTranslation()
  const maxSessions = Math.max(...data.map((d) => d.sessions), 1)
  const maxViews = Math.max(...data.map((d) => d.page_views), 1)
  const hasAnyData = data.some((d) => d.sessions > 0 || d.page_views > 0)
  return (
    <Card className="flex flex-col gap-4 p-6" data-block="weekly">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 flex items-center gap-2 text-base font-bold text-ui-ink">
          <BarChart2 aria-hidden="true" className="h-5 w-5 text-ui-accent-ink" />{t('parent.weekly')}
        </h2>
        <div className="flex items-center gap-4 text-xs text-ui-ink-soft">
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-ui-primary-ink" />{t('parent.sessions')}</span>
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-ui-accent" />{t('parent.pages')}</span>
        </div>
      </div>
      <div className="flex min-h-[120px] flex-1 items-end justify-between gap-2">
        {data.map((day) => {
          const sH = day.sessions === 0 ? 3 : Math.max((day.sessions / maxSessions) * 100, 5)
          const vH = day.page_views === 0 ? 3 : Math.max((day.page_views / maxViews) * 100, 5)
          return (
            <div key={day.date} className="flex flex-1 flex-col items-center gap-1.5">
              <div className="flex h-24 w-full items-end gap-1">
                <div className="flex-1 rounded-t-md bg-ui-primary-ink" style={{ height: `${sH}%`, minHeight: 3 }} title={t('parent.sessionsN', { n: day.sessions })} />
                <div className="flex-1 rounded-t-md bg-ui-accent" style={{ height: `${vH}%`, minHeight: 3 }} title={t('parent.pagesN', { n: day.page_views })} />
              </div>
              <span className="whitespace-nowrap text-[11px] leading-none text-ui-ink-muted">{day.day_ar}</span>
            </div>
          )
        })}
      </div>
      {!hasAnyData && <p className="m-0 text-center text-sm text-ui-ink-muted">{t('parent.noWeekly')}</p>}
    </Card>
  )
}

function Hourly({ data }: { data: HourActivity[] }) {
  const { t } = useTranslation()
  const max = Math.max(...data.map((d) => d.event_count), 1)
  const daytime = data.filter((d) => d.hour >= 6) // 6am–midnight, as on the current screen
  return (
    <Card className="flex flex-col gap-4 p-6" data-block="hourly">
      <h2 className="m-0 flex items-center gap-2 text-base font-bold text-ui-ink">
        <Clock aria-hidden="true" className="h-5 w-5 text-ui-accent-ink" />{t('parent.hourly')}
      </h2>
      <div className="flex h-24 items-end gap-1">
        {daytime.map(({ hour, event_count }) => {
          const heightPct = event_count === 0 ? 3 : Math.max((event_count / max) * 100, 6)
          const opacity = event_count === 0 ? 0.2 : 0.35 + (event_count / max) * 0.65
          return (
            <div key={hour} className="flex-1 rounded-t-md bg-ui-primary-ink" style={{ height: `${heightPct}%`, minHeight: 2, opacity }}
              title={t('parent.hourEvents', { hour: formatHour(hour), n: event_count })} />
          )
        })}
      </div>
      <div className="flex items-center justify-between text-[11px] text-ui-ink-muted">
        <span>{formatHour(6)}</span><span>{formatHour(12)}</span><span>{formatHour(18)}</span><span>{formatHour(0)}</span>
      </div>
    </Card>
  )
}

function Assessments({ scores }: { scores: ParentAssessmentScore[] }) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<'ALL' | 'EXAM' | 'QUIZ'>('ALL')
  const filtered = scores.filter((s) => filter === 'ALL' || s.type === filter)
  const examCount = scores.filter((s) => s.type === 'EXAM').length
  const quizCount = scores.filter((s) => s.type === 'QUIZ').length
  // Teacher's final grade when graded, otherwise the automatic score (same rule as the current screen).
  const graded = scores.filter((s) => s.total_scoreable > 0 || s.review_status === 'REVIEWED')
  const avgPct = graded.length > 0 ? Math.round(graded.reduce((a, s) => a + (s.grade_pct ?? s.score_pct), 0) / graded.length) : null

  return (
    <div className="flex flex-col gap-4">
      {scores.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone="neutral">{t('parent.totalLabel')} <b>{scores.length}</b></Chip>
          {examCount > 0 && <Chip tone="accent">{t('parent.examsLabel')} <b>{examCount}</b></Chip>}
          {quizCount > 0 && <Chip tone="primary">{t('parent.quizzesLabel')} <b>{quizCount}</b></Chip>}
          {avgPct !== null && <Chip tone={gradeKitTone(avgPct)}>{t('parent.avgScore')} <b dir="ltr">{avgPct}%</b></Chip>}
          <div className="ms-auto flex gap-1 rounded-2xl bg-ui-card shadow-ui-card p-1" role="group" aria-label={t('parent.results')}>
            {(['ALL', 'EXAM', 'QUIZ'] as const).map((f) => (
              <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
                className={cn(
                  'min-h-9 cursor-pointer rounded-xl px-3 text-xs font-semibold transition-colors',
                  filter === f ? 'bg-ui-primary text-ui-on-primary' : 'text-ui-ink-soft hover:bg-ui-tint-primary',
                )}>
                {f === 'ALL' ? t('parent.filter.all') : f === 'EXAM' ? t('parent.filter.exams') : t('parent.filter.quizzes')}
              </button>
            ))}
          </div>
        </div>
      )}
      {filtered.length === 0 ? (
        <EmptyState icon={<FileText className="h-7 w-7" />} title={t('parent.noAttempts')}
          action={<p className="m-0 text-sm text-ui-ink-soft">{t('parent.noAttemptsHint')}</p>} />
      ) : (
        <div className="flex flex-col gap-3">{filtered.map((a) => <Attempt key={a.id} attempt={a} />)}</div>
      )}
    </div>
  )
}

function Attempt({ attempt }: { attempt: ParentAssessmentScore }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const isExam = attempt.type === 'EXAM'
  const hasScores = attempt.total_scoreable > 0 || attempt.review_status === 'REVIEWED'
  const pct = attempt.grade_pct ?? attempt.score_pct
  const canOpen = attempt.answers.length > 0
  const when = new Date(attempt.submitted_at)

  const head = (
    <>
      <IconBox tone={hasScores ? gradeKitTone(pct) : 'neutral'} size="lg" className="text-base font-bold tabular-nums">
        {hasScores ? <span dir="ltr">{Math.round(pct)}%</span> : <FileText className="h-6 w-6" />}
      </IconBox>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={isExam ? 'accent' : 'primary'}>{isExam ? t('quiz.typeExam') : t('parent.quiz')}</Chip>
          <ReviewChip status={attempt.review_status} pending={attempt.pending_count} byAi={attempt.graded_by_ai} />
        </span>
        <span className="truncate text-[15.5px] font-bold text-ui-ink" dir="auto">{attempt.title}</span>
        <span className="flex flex-wrap items-center gap-3 text-[13px] text-ui-ink-muted">
          <span>{when.toLocaleDateString(uiLocale(), { year: 'numeric', month: 'long', day: 'numeric' })}</span>
          <span>{when.toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' })}</span>
          {attempt.duration_seconds > 0 && (
            <span className="flex items-center gap-1"><Timer aria-hidden="true" className="h-3.5 w-3.5" />{t('parent.minutes', { n: Math.round(attempt.duration_seconds / 60) })}</span>
          )}
        </span>
      </span>
      <span className="flex flex-none flex-col items-end gap-1">
        {hasScores && (
          <>
            <span className="text-lg font-bold tabular-nums text-ui-ink" dir="ltr">
              {attempt.total_marks
                ? <>{Number(attempt.marks_awarded ?? 0)}<span className="text-sm text-ui-ink-muted">/{Number(attempt.total_marks)}</span></>
                : <>{attempt.score}<span className="text-sm text-ui-ink-muted">/{attempt.total_scoreable}</span></>}
            </span>
            <Chip tone={gradeKitTone(pct)}>{pct >= 70 ? t('parent.grade.excellent') : pct >= 50 ? t('parent.grade.good') : t('parent.grade.weak')}</Chip>
          </>
        )}
        {canOpen && (
          <span className="inline-flex items-center gap-1 text-xs text-ui-ink-muted">
            <ChevronDown aria-hidden="true" className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
            {open ? t('common.hide') : t('parent.details')}
          </span>
        )}
      </span>
    </>
  )

  return (
    <Card className="overflow-hidden" data-attempt={attempt.id}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={canOpen ? open : undefined}
        className="flex w-full cursor-pointer items-center gap-4 p-5 text-start transition-colors hover:bg-ui-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-primary-ink">
        {head}
      </button>
      {attempt.details_hidden && <DetailsHidden openAt={attempt.details_open_at} className="px-5 pb-5 text-ui-ink-soft" />}
      {open && canOpen && (
        <div className="flex flex-col gap-4 border-t border-ui-line p-5">
          <p className="m-0 text-xs font-bold uppercase tracking-wider text-ui-ink-muted">{t('parent.reviewAnswers', { count: attempt.answers.length })}</p>
          <TeacherFeedbackV2 text={attempt.teacher_feedback} by={attempt.reviewed_by} />
          <AnswerReviewV2 records={attempt.answers} />
        </div>
      )}
    </Card>
  )
}
