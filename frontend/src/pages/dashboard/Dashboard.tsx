import { CheckCircle, PlayCircle, Zap, BookOpen, TrendingUp, ClipboardCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { CourseCard } from '@/components/dashboard/CourseCard'
import { useGetCoursesQuery } from '@/services/coursesApi'
import { useTranslation } from 'react-i18next'
import { useGetMyOverviewQuery } from '@/services/resultsApi'
import { ReviewStatusBadge } from '@/components/results/ResultsShared'
import { gradeTone } from '@/lib/grades'
import type { FamilyAttempt } from '@/types/api'
import { useUiVersion } from '@/lib/uiVersion'
import { DashboardV2 } from './v2/DashboardV2'

// ── Stat card ──────────────────────────────────────────────────────────────────
function StatCard({
  value,
  label,
  icon: Icon,
}: {
  value: number | string
  label: string
  icon: React.ElementType
}) {
  return (
    <div className="relative flex flex-col justify-between p-5 rounded-2xl bg-atlantic overflow-hidden min-h-[110px] shadow-md shadow-atlantic/30 cursor-default select-none group">
      {/* Subtle glow ring */}
      <div className="absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/10" />

      {/* Top row: label left, value right */}
      <div className="flex items-start justify-between gap-2">
        <div className="w-10 h-10 rounded-xl bg-chosen-blue/50 flex items-center justify-center flex-shrink-0">
          <Icon className="w-5 h-5 text-gold-light" />
        </div>
        <span className="text-4xl font-bold text-gold-light leading-none tabular-nums">
          {value}
        </span>
      </div>

      {/* Label */}
      <p className="text-sm text-concrete-white/75 mt-3 font-medium">{label}</p>

      {/* Decorative arc */}
      <div className="absolute -bottom-4 -end-4 w-20 h-20 rounded-full bg-white/[0.04]" />
    </div>
  )
}

// ── Progress widget ────────────────────────────────────────────────────────────
function ProgressWidget({ pct, watched, total }: { pct: number; watched: number; total: number }) {
  const { t } = useTranslation()
  return (
    <div className="h-full rounded-2xl border border-border bg-card p-6 flex flex-col items-center justify-center gap-4 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('home.progress')}</p>

      {/* Circular progress */}
      <div className="relative w-28 h-28">
        <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="10" className="text-accent" />
          <circle
            cx="50" cy="50" r="42" fill="none"
            stroke="currentColor" strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={`${2 * Math.PI * 42}`}
            strokeDashoffset={`${2 * Math.PI * 42 * (1 - pct / 100)}`}
            className="text-gold transition-all duration-700"
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-2xl font-bold text-gold">{Math.round(pct)}%</span>
        </div>
      </div>

      <p className="text-xs text-muted-foreground text-center leading-relaxed max-w-[180px]">
        {total ? t('home.lecturesOf', { watched, total }) : t('home.progressHint')}
      </p>
    </div>
  )
}

// ── Activity chart ─────────────────────────────────────────────────────────────
function ActivityChart({ thisWeek, lastWeek }: { thisWeek: number[]; lastWeek: number[] }) {
  const { t } = useTranslation()
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => t(`days.${d}`))
  const hasData = [...thisWeek, ...lastWeek].some((n) => n > 0)
  const maxVal = Math.max(...thisWeek, ...lastWeek, 1)

  return (
    <div className="h-full rounded-2xl border border-border bg-card p-5 flex flex-col gap-4 shadow-sm">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-sm font-bold text-foreground">{t('home.activity')}</p>
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-astral inline-block" />
            {t('home.thisWeek')}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-gold inline-block" />
            {t('home.lastWeek')}
          </span>
        </div>
      </div>

      {/* Bar chart */}
      <div className="flex items-end justify-between gap-1.5 flex-1 pb-1 min-h-[80px]">
        {days.map((day, i) => {
          const thisH = thisWeek[i] === 0 ? 3 : (thisWeek[i] / maxVal) * 100
          const lastH = lastWeek[i] === 0 ? 3 : (lastWeek[i] / maxVal) * 100
          return (
            <div key={day} className="flex flex-col items-center gap-1 flex-1 group"
              title={t('home.dayTooltip', { day, thisWeek: thisWeek[i], lastWeek: lastWeek[i] })}>
              <div className="w-full flex gap-0.5 items-end h-20">
                <div
                  className="flex-1 rounded-t-sm bg-astral/30 group-hover:bg-astral/60 transition-colors"
                  style={{ height: `${thisH}%`, minHeight: 3 }}
                />
                <div
                  className="flex-1 rounded-t-sm bg-gold/30 group-hover:bg-gold/60 transition-colors"
                  style={{ height: `${lastH}%`, minHeight: 3 }}
                />
              </div>
              <span className="text-[9px] text-muted-foreground whitespace-nowrap leading-none">{day}</span>
            </div>
          )
        })}
      </div>

      <p className="text-xs text-muted-foreground text-center pb-1">
        {hasData ? t('home.activityHint') : t('home.activityEmpty')}
      </p>
    </div>
  )
}

// ── Latest results & teacher feedback ─────────────────────────────────────────
function LatestResults({ results, pending }: { results: FamilyAttempt[]; pending: number }) {
  const { t } = useTranslation()
  if (!results.length) return null
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm mb-8">
      <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
        <h2 className="text-base font-bold text-foreground flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-gold" /> {t('home.latestResults')}
        </h2>
        <Link to="/results" className="text-xs text-gold hover:text-gold-light font-medium">{t('home.allResults')}</Link>
      </div>
      {pending > 0 && <p className="text-xs text-gold mb-3">{t('home.pendingGrading', { count: pending })}</p>}
      <div className="divide-y divide-border">
        {results.map((r) => (
          <Link key={r.id} to="/results" className="flex items-center gap-3 py-3 hover:bg-accent/30 rounded-lg px-2 -mx-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-foreground truncate" dir="auto">{r.title}</span>
                <ReviewStatusBadge status={r.review_status} pending={r.pending_count} byAi={r.graded_by_ai} />
              </div>
              {r.teacher_feedback && <p className="text-xs text-gold mt-1 line-clamp-1" dir="auto">💬 {r.teacher_feedback}</p>}
            </div>
            <span className={`text-lg font-bold tabular-nums ${gradeTone(r.grade_pct)}`}>{Math.round(r.grade_pct)}%</span>
          </Link>
        ))}
      </div>
    </div>
  )
}

// ── Dashboard page ─────────────────────────────────────────────────────────────
function DashboardV1() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetCoursesQuery()
  const courseCount = data?.results.length ?? 0
  const preview = data?.results.slice(0, 3) ?? []
  const { data: me } = useGetMyOverviewQuery()

  return (
    <DashboardLayout>
      {/* Stats row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <StatCard value={me?.courses_completed ?? 0} label={t('home.completed')} icon={CheckCircle} />
        <StatCard value={me?.courses_current ?? courseCount} label={t('home.current')} icon={Zap} />
        <StatCard value={me?.lectures_watched ?? 0} label={t('home.lecturesWatched')} icon={PlayCircle} />
      </div>

      {/* Progress + Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-8" style={{ minHeight: 220 }}>
        <ProgressWidget pct={me?.completion_pct ?? 0} watched={me?.lectures_watched ?? 0} total={me?.lectures_total ?? 0} />
        {/* absent while the student_tracking module is off: no chart of zeros then */}
        {(!me || me.this_week) && (
          <div className="lg:col-span-2">
            <ActivityChart thisWeek={me?.this_week ?? [0, 0, 0, 0, 0, 0, 0]} lastWeek={me?.last_week ?? [0, 0, 0, 0, 0, 0, 0]} />
          </div>
        )}
      </div>

      <LatestResults results={me?.latest_results ?? []} pending={me?.pending_reviews ?? 0} />

      {/* Courses section header */}
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-base font-bold text-foreground flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-gold" />
          {t('home.suggested')}
        </h2>
        <Link
          to="/courses"
          className="text-xs text-gold hover:text-gold-light transition-colors font-medium flex items-center gap-1 cursor-pointer"
        >
          {t('common.viewAll')}
        </Link>
      </div>

      {isLoading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-64 rounded-2xl bg-accent animate-pulse" />
          ))}
        </div>
      )}

      {isError && (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground border border-dashed border-border rounded-2xl">
          <BookOpen className="w-10 h-10 mb-3 opacity-30" />
          <p className="text-sm">{t('home.loadError')}</p>
        </div>
      )}

      {data && data.results.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground border border-dashed border-border rounded-2xl">
          <BookOpen className="w-10 h-10 mb-3 opacity-40" />
          <p className="font-medium">{t('courses.none')}</p>
          <p className="text-xs mt-1">{t('home.followUs')}</p>
        </div>
      )}

      {preview.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {preview.map((course) => (
            <CourseCard key={course.id} course={course} />
          ))}
        </div>
      )}
    </DashboardLayout>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function Dashboard() {
  return useUiVersion() === 'v2' ? <DashboardV2 /> : <DashboardV1 />
}
