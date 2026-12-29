import { DetailsHidden } from '@/components/results/DetailsHidden'
import { useState } from 'react'
import {
  Clock, BookOpen, Play, CheckCircle2, XCircle, BarChart2, Timer, User, School, MapPin, Phone, BadgeCheck, AlertCircle, TrendingUp, FileText, ChevronDown, ChevronUp,
} from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { useGetParentDashboardQuery } from '@/services/parentApi'
import type {
  StudentAnalytics, ParentCourseProgress,
  ParentAssessmentScore, WeeklyActivity, HourActivity,
} from '@/types/api'
import { useTranslation } from 'react-i18next'
import { uiLocale } from '@/lib/format'
import { formatHour, formatRelativeTime, formatWatchTime } from './parentFormat'
import { AnswerReviewList, ReviewStatusBadge, StrengthsWeaknesses, TeacherFeedback, TeacherNotesList } from '@/components/results/ResultsShared'
import { useUiVersion } from '@/lib/uiVersion'
import { ParentDashboardV2 } from './v2/ParentDashboardV2'

// ── Stat Card ──────────────────────────────────────────────────────────────────

function StatCard({
  icon: Icon, label, value, sub, accent = false,
}: {
  icon: React.ElementType
  label: string
  value: string | number
  sub?: string
  accent?: boolean
}) {
  return (
    <div className="relative flex flex-col justify-between p-5 rounded-2xl bg-atlantic overflow-hidden min-h-[110px] shadow-md shadow-atlantic/30 cursor-default select-none group">
      <div className="absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/10" />

      <div className="flex items-start justify-between gap-2">
        <div className="w-10 h-10 rounded-xl bg-chosen-blue/50 flex items-center justify-center flex-shrink-0">
          <Icon className={`w-5 h-5 ${accent ? 'text-astral' : 'text-gold-light'}`} />
        </div>
        <span className={`text-3xl font-bold leading-none tabular-nums ${accent ? 'text-astral' : 'text-gold-light'}`}>
          {value}
        </span>
      </div>

      <div className="mt-3">
        <p className="text-sm text-concrete-white/75 font-medium">{label}</p>
        {sub && <p className="text-xs text-concrete-white/40 mt-0.5">{sub}</p>}
      </div>

      <div className="absolute -bottom-4 -end-4 w-20 h-20 rounded-full bg-white/[0.04]" />
    </div>
  )
}

// ── Student Info Card ──────────────────────────────────────────────────────────

function StudentInfoCard({ info }: { info: StudentAnalytics['student'] }) {
  const { t } = useTranslation()
  return (
    <div className="rounded-2xl border border-border bg-card p-5 mb-6 flex items-center gap-5 flex-wrap shadow-sm">
      {/* Avatar */}
      <div className="w-14 h-14 rounded-2xl bg-atlantic flex items-center justify-center flex-shrink-0 ring-2 ring-gold/30">
        <User className="w-7 h-7 text-gold-light" />
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap mb-1">
          <h2 className="text-lg font-bold text-foreground">{info.name}</h2>
          {info.is_approved ? (
            <span className="flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
              <BadgeCheck className="w-3.5 h-3.5" /> {t('parent.approved')}
            </span>
          ) : (
            <span className="flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400">
              <AlertCircle className="w-3.5 h-3.5" /> {t('parent.waiting')}
            </span>
          )}
        </div>
        <div className="flex items-center gap-4 flex-wrap text-sm text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <School className="w-3.5 h-3.5 text-astral" /> {info.grade}
          </span>
          <span className="flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-astral" /> {info.school}
          </span>
          <span className="flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-astral" /> {info.governorate}
          </span>
          <span className="flex items-center gap-1.5" dir="ltr">
            <Phone className="w-3.5 h-3.5 text-astral" /> {info.phone}
          </span>
        </div>
      </div>
    </div>
  )
}

// ── Lecture Progress Bar ───────────────────────────────────────────────────────

function LectureProgressBar({ watched, total, notWatched }: {
  watched: number; total: number; notWatched: number
}) {
  const pct = total > 0 ? Math.round((watched / total) * 100) : 0
  const { t } = useTranslation()

  return (
    <div className="rounded-2xl border border-border bg-card p-5 mb-6 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm font-bold text-foreground flex items-center gap-2">
          <Play className="w-4 h-4 text-gold" /> {t('parent.lectureProgress')}
        </p>
        <span className="text-2xl font-bold text-gold tabular-nums">{pct}%</span>
      </div>

      {/* Bar */}
      <div className="relative h-3 rounded-full bg-accent overflow-hidden mb-4">
        <div
          className="absolute inset-y-0 start-0 rounded-full bg-gradient-to-l from-gold-light to-gold transition-all duration-700"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Legend */}
      <div className="flex items-center gap-6 text-xs text-muted-foreground flex-wrap">
        <span className="flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          {t('parent.watched')} <strong className="text-foreground ms-1">{watched}</strong>
        </span>
        <span className="flex items-center gap-1.5">
          <XCircle className="w-3.5 h-3.5 text-red-400" />
          {t('parent.notWatched')} <strong className="text-foreground ms-1">{notWatched}</strong>
        </span>
        <span className="flex items-center gap-1.5 ms-auto">
          {t('parent.totalLabel')} <strong className="text-foreground ms-1">{total}</strong>
        </span>
      </div>
    </div>
  )
}

// ── Course Progress Card ────────────────────────────────────────────────────────

function CourseProgressCard({ course }: { course: ParentCourseProgress }) {
  const { t } = useTranslation()
  const pct = course.completion_pct
  const radius = 30
  const circ = 2 * Math.PI * radius
  const offset = circ * (1 - pct / 100)

  return (
    <div className="rounded-2xl border border-border bg-card p-4 flex flex-col gap-3 shadow-sm hover:border-gold/30 transition-colors">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-foreground leading-snug line-clamp-2">{course.title}</p>
          {course.last_accessed && (
            <p className="text-xs text-muted-foreground mt-0.5">
              {t('parent.lastVisit', { when: formatRelativeTime(course.last_accessed) })}
            </p>
          )}
        </div>
        {/* Circular progress */}
        <div className="relative w-16 h-16 flex-shrink-0">
          <svg className="w-full h-full -rotate-90" viewBox="0 0 80 80">
            <circle cx="40" cy="40" r={radius} fill="none" stroke="currentColor"
              strokeWidth="8" className="text-accent" />
            <circle cx="40" cy="40" r={radius} fill="none" stroke="currentColor"
              strokeWidth="8" strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={offset}
              className="text-gold transition-all duration-700" />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-xs font-bold text-gold">{Math.round(pct)}%</span>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className={`grid ${course.visit_count !== undefined ? 'grid-cols-3' : 'grid-cols-2'} gap-2 pt-2 border-t border-border`}>
        <div className="text-center">
          <p className="text-base font-bold text-gold-light">{course.lectures_watched}</p>
          <p className="text-[10px] text-muted-foreground leading-tight">{t('parent.watchedShort')}</p>
        </div>
        <div className="text-center border-x border-border">
          <p className="text-base font-bold text-concrete-white/70">{course.total_lectures}</p>
          <p className="text-[10px] text-muted-foreground leading-tight">{t('parent.totalShort')}</p>
        </div>
        {course.visit_count !== undefined && (
          <div className="text-center">
            <p className="text-base font-bold text-astral">{course.visit_count}</p>
            <p className="text-[10px] text-muted-foreground leading-tight">{t('parent.visits')}</p>
          </div>
        )}
      </div>

      {course.watch_time_minutes !== undefined && course.watch_time_minutes > 0 && (
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <Timer className="w-3 h-3 text-astral" />
          {t('parent.watchTime', { time: formatWatchTime(course.watch_time_minutes) })}
        </p>
      )}
    </div>
  )
}

// ── Weekly Activity Chart ──────────────────────────────────────────────────────

function WeeklyActivityChart({ data }: { data: WeeklyActivity[] }) {
  const { t } = useTranslation()
  const maxSessions = Math.max(...data.map(d => d.sessions), 1)
  const maxViews = Math.max(...data.map(d => d.page_views), 1)
  const hasAnyData = data.some(d => d.sessions > 0 || d.page_views > 0)

  return (
    <div className="rounded-2xl border border-border bg-card p-5 h-full shadow-sm flex flex-col gap-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-sm font-bold text-foreground flex items-center gap-2">
          <BarChart2 className="w-4 h-4 text-gold" /> {t('parent.weekly')}
        </p>
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-gold inline-block" /> {t('parent.sessions')}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-astral inline-block" /> {t('parent.pages')}
          </span>
        </div>
      </div>

      <div className="flex items-end justify-between gap-1.5 flex-1 min-h-[80px]">
        {data.map((day) => {
          const sH = day.sessions === 0 ? 3 : Math.max((day.sessions / maxSessions) * 100, 5)
          const vH = day.page_views === 0 ? 3 : Math.max((day.page_views / maxViews) * 100, 5)
          return (
            <div key={day.date} className="flex flex-col items-center gap-1 flex-1 group">
              <div className="w-full flex gap-0.5 items-end h-20">
                <div
                  className="flex-1 rounded-t-sm bg-gold/40 group-hover:bg-gold/70 transition-colors"
                  style={{ height: `${sH}%`, minHeight: 3 }}
                  title={t('parent.sessionsN', { n: day.sessions })}
                />
                <div
                  className="flex-1 rounded-t-sm bg-astral/30 group-hover:bg-astral/60 transition-colors"
                  style={{ height: `${vH}%`, minHeight: 3 }}
                  title={t('parent.pagesN', { n: day.page_views })}
                />
              </div>
              <span className="text-[9px] text-muted-foreground whitespace-nowrap leading-none">{day.day_ar}</span>
            </div>
          )
        })}
      </div>

      {!hasAnyData && (
        <p className="text-xs text-muted-foreground text-center py-2">
          {t('parent.noWeekly')}
        </p>
      )}
    </div>
  )
}

// ── Score Ring ────────────────────────────────────────────────────────────────

function ScoreRing({ pct, size = 56 }: { pct: number; size?: number }) {
  const r = (size - 10) / 2
  const circ = 2 * Math.PI * r
  const color = pct >= 70 ? 'var(--status-good)' : pct >= 50 ? 'var(--status-warn)' : 'var(--status-bad)'
  const textColor = pct >= 70 ? 'text-emerald-400' : pct >= 50 ? 'text-gold' : 'text-red-400'

  return (
    <div className="relative flex-shrink-0" style={{ width: size, height: size }}>
      <svg className="w-full h-full -rotate-90" viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke="currentColor" strokeWidth="5" className="text-accent" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none"
          strokeWidth="5" strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - pct / 100)}
          style={{ stroke: color, transition: 'stroke-dashoffset 0.8s ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className={`font-bold ${textColor}`} style={{ fontSize: size < 60 ? 11 : 13 }}>
          {Math.round(pct)}%
        </span>
      </div>
    </div>
  )
}

// ── Question Review ───────────────────────────────────────────────────────────

function AttemptCard({ attempt }: { attempt: ParentAssessmentScore }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const isExam = attempt.type === 'EXAM'
  const scoreable = attempt.total_scoreable
  const hasScores = scoreable > 0 || attempt.review_status === 'REVIEWED'
  // Teacher's final grade once graded, otherwise the automatic score
  const pct = attempt.grade_pct ?? attempt.score_pct

  return (
    <div className={`rounded-2xl border bg-card shadow-sm overflow-hidden transition-colors ${
      isExam ? 'border-gold/30' : 'border-astral/20'
    }`}>
      {/* Header row — always visible */}
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center gap-4 p-4 hover:bg-accent/40 transition-colors cursor-pointer text-start"
      >
        {/* Score ring */}
        {hasScores ? (
          <ScoreRing pct={pct} size={56} />
        ) : (
          <div className="w-14 h-14 rounded-full bg-accent/60 flex items-center justify-center flex-shrink-0">
            <FileText className="w-6 h-6 text-muted-foreground" />
          </div>
        )}

        {/* Info */}
        <div className="flex-1 min-w-0 text-start">
          <div className="flex items-center gap-2 flex-wrap mb-0.5">
            <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
              isExam ? 'bg-gold/15 text-gold' : 'bg-astral/15 text-astral'
            }`}>
              {isExam ? t('quiz.typeExam') : t('parent.quiz')}
            </span>
            <p className="text-sm font-bold text-foreground truncate">{attempt.title}</p>
            <ReviewStatusBadge status={attempt.review_status} pending={attempt.pending_count} byAi={attempt.graded_by_ai} />
          </div>
          <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
            <span>
              {new Date(attempt.submitted_at).toLocaleDateString(uiLocale(), {
                year: 'numeric', month: 'long', day: 'numeric',
              })}
            </span>
            <span>
              {new Date(attempt.submitted_at).toLocaleTimeString(uiLocale(), {
                hour: '2-digit', minute: '2-digit',
              })}
            </span>
            {attempt.duration_seconds > 0 && (
              <span className="flex items-center gap-1">
                <Timer className="w-3 h-3" />
                {t('parent.minutes', { n: Math.round(attempt.duration_seconds / 60) })}
              </span>
            )}
          </div>
        </div>

        {/* Score numbers */}
        <div className="flex-shrink-0 text-end space-y-0.5">
          {hasScores && (
            <>
              <p className="text-lg font-bold text-foreground tabular-nums" dir="ltr">
                {attempt.total_marks
                  ? <>{Number(attempt.marks_awarded ?? 0)}<span className="text-muted-foreground text-sm">/{Number(attempt.total_marks)}</span></>
                  : <>{attempt.score}<span className="text-muted-foreground text-sm">/{scoreable}</span></>}
              </p>
              <p className={`text-xs font-bold ${
                pct >= 70
                  ? 'text-emerald-400'
                  : pct >= 50
                    ? 'text-gold'
                    : 'text-red-400'
              }`}>
                {pct >= 70 ? t('parent.grade.excellent') : pct >= 50 ? t('parent.grade.good') : t('parent.grade.weak')}
              </p>
            </>
          )}
          {/* Expand toggle */}
          {attempt.answers.length > 0 && (
            <div className={`flex items-center gap-1 text-[10px] mt-1 ${
              expanded ? 'text-gold' : 'text-muted-foreground'
            }`}>
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              {expanded ? t('common.hide') : t('parent.details')}
            </div>
          )}
        </div>
      </button>

      {attempt.details_hidden && <DetailsHidden openAt={attempt.details_open_at} className="px-4 pb-4 text-muted-foreground" />}
      {/* Expanded: question breakdown */}
      {expanded && attempt.answers.length > 0 && (
        <div className="border-t border-border p-4 space-y-3 bg-background/40">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
            {t('parent.reviewAnswers', { count: attempt.answers.length })}
          </p>
          <TeacherFeedback text={attempt.teacher_feedback} by={attempt.reviewed_by} />
          <AnswerReviewList records={attempt.answers} />
        </div>
      )}
    </div>
  )
}

// ── Assessment Panel ──────────────────────────────────────────────────────────

function AssessmentPanel({ scores }: { scores: ParentAssessmentScore[] }) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<'ALL' | 'EXAM' | 'QUIZ'>('ALL')

  const filtered = scores.filter(s => filter === 'ALL' || s.type === filter)

  const examCount = scores.filter(s => s.type === 'EXAM').length
  const quizCount = scores.filter(s => s.type === 'QUIZ').length
  // Teacher's final grade when graded, otherwise the automatic score (same rule as "My results").
  const graded = scores.filter(s => s.total_scoreable > 0 || s.review_status === 'REVIEWED')
  const avgPct = graded.length > 0
    ? Math.round(graded.reduce((a, s) => a + (s.grade_pct ?? s.score_pct), 0) / graded.length)
    : null

  return (
    <div className="space-y-4">
      {/* Summary strip */}
      {scores.length > 0 && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 bg-card border border-border rounded-xl px-4 py-2.5 text-sm shadow-sm">
            <FileText className="w-4 h-4 text-gold" />
            <span className="text-muted-foreground">{t('parent.totalLabel')}</span>
            <span className="font-bold text-foreground">{scores.length}</span>
          </div>
          {examCount > 0 && (
            <div className="flex items-center gap-2 bg-card border border-gold/30 rounded-xl px-4 py-2.5 text-sm shadow-sm">
              <span className="text-muted-foreground">{t('parent.examsLabel')}</span>
              <span className="font-bold text-gold">{examCount}</span>
            </div>
          )}
          {quizCount > 0 && (
            <div className="flex items-center gap-2 bg-card border border-astral/30 rounded-xl px-4 py-2.5 text-sm shadow-sm">
              <span className="text-muted-foreground">{t('parent.quizzesLabel')}</span>
              <span className="font-bold text-astral">{quizCount}</span>
            </div>
          )}
          {avgPct !== null && (
            <div className={`flex items-center gap-2 bg-card border rounded-xl px-4 py-2.5 text-sm shadow-sm ${
              avgPct >= 70 ? 'border-emerald-500/30' : avgPct >= 50 ? 'border-gold/30' : 'border-red-400/30'
            }`}>
              <span className="text-muted-foreground">{t('parent.avgScore')}</span>
              <span className={`font-bold ${
                avgPct >= 70 ? 'text-emerald-400' : avgPct >= 50 ? 'text-gold' : 'text-red-400'
              }`}>{avgPct}%</span>
            </div>
          )}

          {/* Filter tabs */}
          <div className="ms-auto flex gap-1">
            {(['ALL', 'EXAM', 'QUIZ'] as const).map(f => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  filter === f
                    ? 'bg-gold text-chosen-blue shadow-sm'
                    : 'bg-accent text-muted-foreground hover:bg-accent/80'
                }`}
              >
                {f === 'ALL' ? t('parent.filter.all') : f === 'EXAM' ? t('parent.filter.exams') : t('parent.filter.quizzes')}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Attempt cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground">
          <FileText className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p className="font-medium">{t('parent.noAttempts')}</p>
          <p className="text-xs mt-1">{t('parent.noAttemptsHint')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((attempt) => (
            <AttemptCard key={attempt.id} attempt={attempt} />
          ))}
        </div>
      )}
    </div>
  )
}

// ── Hourly Activity Heatmap ────────────────────────────────────────────────────

function HourlyActivity({ data }: { data: HourActivity[] }) {
  const { t } = useTranslation()
  const max = Math.max(...data.map(d => d.event_count), 1)
  const hasData = data.some(d => d.event_count > 0)

  // Show only 6am–midnight for cleaner display
  const daytime = data.filter(d => d.hour >= 6)

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <p className="text-sm font-bold text-foreground flex items-center gap-2 mb-4">
        <Clock className="w-4 h-4 text-gold" /> {t('parent.hourly')}
      </p>

      {!hasData ? (
        <p className="text-xs text-muted-foreground text-center py-6">{t('parent.notEnough')}</p>
      ) : (
        <div className="flex items-end gap-1 h-16">
          {daytime.map(({ hour, event_count }) => {
            const heightPct = event_count === 0 ? 3 : Math.max((event_count / max) * 100, 6)
            const opacity = event_count === 0 ? 0.15 : 0.3 + (event_count / max) * 0.7
            return (
              <div key={hour} className="flex-1 flex flex-col items-center gap-1 group">
                <div
                  className="w-full rounded-t-sm bg-astral transition-all duration-500 group-hover:bg-gold cursor-default"
                  style={{ height: `${heightPct}%`, minHeight: 2, opacity }}
                  title={t('parent.hourEvents', { hour: formatHour(hour), n: event_count })}
                />
              </div>
            )
          })}
        </div>
      )}

      {hasData && (
        <div className="flex items-center justify-between mt-2 text-[10px] text-muted-foreground">
          <span>{formatHour(6)}</span>
          <span>{formatHour(12)}</span>
          <span>{formatHour(18)}</span>
          <span>{formatHour(0)}</span>
        </div>
      )}
    </div>
  )
}

// ── Student Selector ───────────────────────────────────────────────────────────

function StudentSelector({
  students,
  selectedIdx,
  onSelect,
}: {
  students: StudentAnalytics[]
  selectedIdx: number
  onSelect: (i: number) => void
}) {
  if (students.length <= 1) return null
  return (
    <div className="flex gap-2 mb-6 flex-wrap">
      {students.map((s, i) => (
        <button
          key={s.student.id}
          onClick={() => onSelect(i)}
          className={`px-4 py-2 rounded-xl text-sm font-medium transition-all cursor-pointer ${
            i === selectedIdx
              ? 'bg-gold text-chosen-blue shadow-md'
              : 'bg-accent text-muted-foreground hover:bg-accent/80'
          }`}
        >
          {s.student.name.split(' ').slice(0, 2).join(' ')}
        </button>
      ))}
    </div>
  )
}

// ── Empty State ────────────────────────────────────────────────────────────────

function EmptyState() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
      <User className="w-12 h-12 mb-4 opacity-30" />
      <p className="font-medium text-foreground">{t('parent.noStudents')}</p>
      <p className="text-sm mt-1">{t('parent.noStudentsHint')}</p>
    </div>
  )
}

// ── Skeleton ───────────────────────────────────────────────────────────────────

function Skeleton() {
  return (
    <div className="animate-pulse space-y-4">
      <div className="h-20 rounded-2xl bg-accent" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="h-[110px] rounded-2xl bg-accent" />
        ))}
      </div>
      <div className="h-16 rounded-2xl bg-accent" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-48 rounded-2xl bg-accent" />
        ))}
      </div>
    </div>
  )
}

// ── Parent Dashboard ───────────────────────────────────────────────────────────

function ParentDashboardV1() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetParentDashboardQuery()
  const [selectedIdx, setSelectedIdx] = useState(0)

  const student = data?.students[selectedIdx]

  return (
    <DashboardLayout>
      {/* Page header */}
      <div className="flex items-start justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-gold" />
            {t('parent.title')}
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t('parent.subtitle')}
          </p>
        </div>
      </div>

      {isLoading && <Skeleton />}

      {isError && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <AlertCircle className="w-10 h-10 mb-3 opacity-40" />
          <p className="font-medium">{t('parent.loadError')}</p>
          <p className="text-sm mt-1">{t('common.tryRefresh')}</p>
        </div>
      )}

      {data && data.students.length === 0 && <EmptyState />}

      {data && data.students.length > 0 && (
        <>
          <StudentSelector
            students={data.students}
            selectedIdx={selectedIdx}
            onSelect={setSelectedIdx}
          />

          {student && (
            <>
              {/* Student info */}
              <StudentInfoCard info={student.student} />

              {/* Stats row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-3 mb-6">
                <StatCard
                  icon={Clock}
                  label={t('parent.lastLogin')}
                  value={student.last_login ? formatRelativeTime(student.last_login) : t('parent.never')}
                  sub={student.last_login
                    ? new Date(student.last_login).toLocaleDateString(uiLocale())
                    : undefined}
                />
                {student.total_sessions !== undefined && (
                  <StatCard
                    icon={BarChart2}
                    label={t('parent.stat.sessions')}
                    value={student.total_sessions}
                    sub={t('parent.stat.sessionsSub')}
                  />
                )}
                <StatCard
                  icon={BookOpen}
                  label={t('parent.stat.courses')}
                  value={student.courses_count}
                  sub={t('parent.stat.coursesSub')}
                />
                {student.total_watch_time_minutes !== undefined && (
                  <StatCard
                    icon={Timer}
                    label={t('parent.stat.watch')}
                    value={formatWatchTime(student.total_watch_time_minutes)}
                    sub={t('parent.totalShort')}
                  />
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                <StatCard
                  icon={CheckCircle2}
                  label={t('parent.stat.watched')}
                  value={student.lectures_watched}
                  sub={t('parent.stat.lectureSub')}
                />
                <StatCard
                  icon={XCircle}
                  label={t('parent.stat.unwatched')}
                  value={student.lectures_not_watched}
                  sub={t('parent.stat.remainingSub')}
                  accent
                />
                <StatCard
                  icon={Play}
                  label={t('parent.stat.totalLectures')}
                  value={student.lectures_total}
                  sub={t('parent.stat.inVisited')}
                />
                {student.avg_session_duration_minutes !== undefined && (
                  <StatCard
                    icon={Timer}
                    label={t('parent.stat.avgSession')}
                    value={student.avg_session_duration_minutes > 0
                      ? t('common.minAbbr', { n: student.avg_session_duration_minutes })
                      : '—'}
                    sub={t('parent.stat.perSession')}
                  />
                )}
              </div>

              {/* Lecture progress bar */}
              {student.lectures_total > 0 && (
                <LectureProgressBar
                  watched={student.lectures_watched}
                  total={student.lectures_total}
                  notWatched={student.lectures_not_watched}
                />
              )}

              {/* Course progress grid */}
              {student.course_progress.length > 0 && (
                <section className="mb-6">
                  <h2 className="text-sm font-bold text-foreground flex items-center gap-2 mb-4">
                    <BookOpen className="w-4 h-4 text-gold" /> {t('parent.courseProgress')}
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {student.course_progress.map((c) => (
                      <CourseProgressCard key={c.course_id} course={c} />
                    ))}
                  </div>
                </section>
              )}

              {/* Weekly chart */}
              {student.weekly_activity && (
                <div className="mb-6">
                  <WeeklyActivityChart data={student.weekly_activity} />
                </div>
              )}

              {/* Hourly heatmap */}
              {student.activity_by_hour?.some(d => d.event_count > 0) && (
                <div className="mb-6">
                  <HourlyActivity data={student.activity_by_hour} />
                </div>
              )}

              {/* Strengths / weaknesses from graded answers */}
              {student.results_overview && (student.results_overview.strengths.length > 0 || student.results_overview.weaknesses.length > 0) && (
                <section className="mb-6">
                  <h2 className="text-sm font-bold text-foreground flex items-center gap-2 mb-4">
                    <BarChart2 className="w-4 h-4 text-gold" /> {t('parent.topics')}
                  </h2>
                  <StrengthsWeaknesses strengths={student.results_overview.strengths} weaknesses={student.results_overview.weaknesses} />
                </section>
              )}

              {/* Notes the teachers shared with the family */}
              <section className="mb-6">
                <h2 className="text-sm font-bold text-foreground flex items-center gap-2 mb-4">
                  <FileText className="w-4 h-4 text-gold" /> {t('parent.teacherNotes')}
                </h2>
                <TeacherNotesList notes={student.teacher_notes ?? []} emptyText={t('parent.noTeacherNotes')} />
              </section>

              {/* Assessment results — full-width, prominent */}
              {student.assessment_scores && (
              <section>
                <h2 className="text-sm font-bold text-foreground flex items-center gap-2 mb-4">
                  <FileText className="w-4 h-4 text-gold" /> {t('parent.results')}
                </h2>
                <AssessmentPanel scores={student.assessment_scores} />
              </section>
              )}

              {/* All zeroes empty state */}
              {!student.total_sessions && student.courses_count === 0 && !student.assessment_scores?.length && (
                <div className="rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground">
                  <BarChart2 className="w-10 h-10 mx-auto mb-3 opacity-30" />
                  <p className="font-medium">{t('parent.noActivity')}</p>
                  <p className="text-xs mt-1">{t('parent.noActivityHint')}</p>
                </div>
              )}
            </>
          )}
        </>
      )}
    </DashboardLayout>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function ParentDashboard() {
  return useUiVersion() === 'v2' ? <ParentDashboardV2 /> : <ParentDashboardV1 />
}
