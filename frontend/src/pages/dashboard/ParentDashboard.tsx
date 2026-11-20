import { useState } from 'react'
import {
  Clock, BookOpen, Play, CheckCircle2, XCircle, BarChart2,
  Timer, User, School, MapPin, Phone, BadgeCheck, AlertCircle,
  TrendingUp, FileText, ChevronDown, ChevronUp, CheckCircle, MinusCircle,
} from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { useGetParentDashboardQuery } from '@/services/parentApi'
import type {
  StudentAnalytics, ParentCourseProgress,
  ParentAssessmentScore, AttemptAnswerRecord, WeeklyActivity, HourActivity,
} from '@/types/api'

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime()
  const m = Math.floor(diff / 60000)
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  if (m < 1) return 'الآن'
  if (m < 60) return `منذ ${m} دقيقة`
  if (h < 24) return `منذ ${h} ساعة`
  if (d < 7) return `منذ ${d} يوم`
  return new Date(isoString).toLocaleDateString('ar-EG', { month: 'short', day: 'numeric' })
}

function formatWatchTime(minutes: number): string {
  if (minutes < 1) return '٠ د'
  if (minutes < 60) return `${Math.round(minutes)} دقيقة`
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return m > 0 ? `${h} س ${m} د` : `${h} ساعة`
}

function formatHour(h: number): string {
  const period = h < 12 ? 'ص' : 'م'
  const display = h === 0 ? 12 : h > 12 ? h - 12 : h
  return `${display} ${period}`
}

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

      <div className="absolute -bottom-4 -left-4 w-20 h-20 rounded-full bg-white/[0.04]" />
    </div>
  )
}

// ── Student Info Card ──────────────────────────────────────────────────────────

function StudentInfoCard({ info }: { info: StudentAnalytics['student'] }) {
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
              <BadgeCheck className="w-3.5 h-3.5" /> موافق عليه
            </span>
          ) : (
            <span className="flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400">
              <AlertCircle className="w-3.5 h-3.5" /> في الانتظار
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

  return (
    <div className="rounded-2xl border border-border bg-card p-5 mb-6 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm font-bold text-foreground flex items-center gap-2">
          <Play className="w-4 h-4 text-gold" /> تقدم المحاضرات
        </p>
        <span className="text-2xl font-bold text-gold tabular-nums">{pct}%</span>
      </div>

      {/* Bar */}
      <div className="relative h-3 rounded-full bg-accent overflow-hidden mb-4">
        <div
          className="absolute inset-y-0 right-0 rounded-full bg-gradient-to-l from-gold-light to-gold transition-all duration-700"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Legend */}
      <div className="flex items-center gap-6 text-xs text-muted-foreground flex-wrap">
        <span className="flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          تمت مشاهدتها: <strong className="text-foreground mr-1">{watched}</strong>
        </span>
        <span className="flex items-center gap-1.5">
          <XCircle className="w-3.5 h-3.5 text-red-400" />
          لم تُشاهَد بعد: <strong className="text-foreground mr-1">{notWatched}</strong>
        </span>
        <span className="flex items-center gap-1.5 mr-auto">
          الإجمالي: <strong className="text-foreground mr-1">{total}</strong>
        </span>
      </div>
    </div>
  )
}

// ── Course Progress Card ────────────────────────────────────────────────────────

function CourseProgressCard({ course }: { course: ParentCourseProgress }) {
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
              آخر دخول: {formatRelativeTime(course.last_accessed)}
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
      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-border">
        <div className="text-center">
          <p className="text-base font-bold text-gold-light">{course.lectures_watched}</p>
          <p className="text-[10px] text-muted-foreground leading-tight">شاهد</p>
        </div>
        <div className="text-center border-x border-border">
          <p className="text-base font-bold text-concrete-white/70">{course.total_lectures}</p>
          <p className="text-[10px] text-muted-foreground leading-tight">إجمالي</p>
        </div>
        <div className="text-center">
          <p className="text-base font-bold text-astral">{course.visit_count}</p>
          <p className="text-[10px] text-muted-foreground leading-tight">زيارة</p>
        </div>
      </div>

      {course.watch_time_minutes > 0 && (
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <Timer className="w-3 h-3 text-astral" />
          وقت المشاهدة: {formatWatchTime(course.watch_time_minutes)}
        </p>
      )}
    </div>
  )
}

// ── Weekly Activity Chart ──────────────────────────────────────────────────────

function WeeklyActivityChart({ data }: { data: WeeklyActivity[] }) {
  const maxSessions = Math.max(...data.map(d => d.sessions), 1)
  const maxViews = Math.max(...data.map(d => d.page_views), 1)
  const hasAnyData = data.some(d => d.sessions > 0 || d.page_views > 0)

  return (
    <div className="rounded-2xl border border-border bg-card p-5 h-full shadow-sm flex flex-col gap-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-sm font-bold text-foreground flex items-center gap-2">
          <BarChart2 className="w-4 h-4 text-gold" /> النشاط الأسبوعي
        </p>
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-gold inline-block" /> جلسات
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-astral inline-block" /> صفحات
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
                  title={`جلسات: ${day.sessions}`}
                />
                <div
                  className="flex-1 rounded-t-sm bg-astral/30 group-hover:bg-astral/60 transition-colors"
                  style={{ height: `${vH}%`, minHeight: 3 }}
                  title={`صفحات: ${day.page_views}`}
                />
              </div>
              <span className="text-[9px] text-muted-foreground whitespace-nowrap leading-none">{day.day_ar}</span>
            </div>
          )
        })}
      </div>

      {!hasAnyData && (
        <p className="text-xs text-muted-foreground text-center py-2">
          لا يوجد نشاط مسجّل خلال الأسبوع الماضي
        </p>
      )}
    </div>
  )
}

// ── Score Ring ────────────────────────────────────────────────────────────────

function ScoreRing({ pct, size = 56 }: { pct: number; size?: number }) {
  const r = (size - 10) / 2
  const circ = 2 * Math.PI * r
  const color = pct >= 70 ? '#22c55e' : pct >= 50 ? '#c9922a' : '#ef4444'
  const textColor = pct >= 70 ? 'text-emerald-400' : pct >= 50 ? 'text-gold' : 'text-red-400'

  return (
    <div className="relative flex-shrink-0" style={{ width: size, height: size }}>
      <svg className="w-full h-full -rotate-90" viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke="currentColor" strokeWidth="5" className="text-accent" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke={color} strokeWidth="5" strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - pct / 100)}
          style={{ transition: 'stroke-dashoffset 0.8s ease' }}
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

function QuestionReview({ qa, idx }: { qa: AttemptAnswerRecord; idx: number }) {
  const isRewrite = (qa.type === 'REWRITE' || qa.type === 'SHORT_ANSWER')
  const statusIcon = isRewrite
    ? <MinusCircle className="w-4 h-4 text-muted-foreground flex-shrink-0" />
    : qa.is_correct
      ? <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0" />
      : <XCircle className="w-4 h-4 text-red-400 flex-shrink-0" />

  const borderCls = isRewrite
    ? 'border-border'
    : qa.is_correct
      ? 'border-emerald-500/30 bg-emerald-500/5'
      : 'border-red-400/30 bg-red-400/5'

  return (
    <div className={`rounded-xl border p-4 space-y-3 ${borderCls}`}>
      {/* Question header */}
      <div className="flex items-start gap-2">
        {statusIcon}
        <div className="flex-1 min-w-0">
          <span className="text-xs font-bold text-muted-foreground ml-1">س{idx + 1}.</span>
          <span className="text-sm text-foreground leading-relaxed">{qa.text}</span>
        </div>
      </div>

      {/* CHOICES / TRUE_FALSE / MULTI_CHOICES */}
      {qa.type !== 'REWRITE' && qa.type !== 'SHORT_ANSWER' && qa.choices.length > 0 && (
        <div className="space-y-1.5 pr-6">
          {qa.choices.map((choice) => {
            const isSelected = qa.selected_ids.includes(choice.id)
            const isCorrect = qa.correct_ids.includes(choice.id)
            let cls = 'bg-accent/40 text-muted-foreground'
            if (isCorrect) cls = 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
            if (isSelected && !isCorrect) cls = 'bg-red-400/15 text-red-400 border border-red-400/30'
            return (
              <div key={choice.id} className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium ${cls}`}>
                {isCorrect
                  ? <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" />
                  : isSelected
                    ? <XCircle className="w-3.5 h-3.5 flex-shrink-0" />
                    : <span className="w-3.5 h-3.5 flex-shrink-0 rounded-full border border-current opacity-40" />
                }
                {choice.text}
                {isSelected && !isCorrect && (
                  <span className="mr-auto text-[10px] opacity-70">إجابة الطالب</span>
                )}
                {isCorrect && (
                  <span className="mr-auto text-[10px] opacity-70">الإجابة الصحيحة</span>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* REWRITE */}
      {(qa.type === 'REWRITE' || qa.type === 'SHORT_ANSWER') && (
        <div className="pr-6 space-y-1">
          <p className="text-[10px] text-muted-foreground">إجابة الطالب (تحتاج مراجعة يدوية):</p>
          <p className="text-xs text-foreground bg-accent/60 px-3 py-2 rounded-lg min-h-[36px]">
            {qa.text_answer || <span className="opacity-40">لم يكتب إجابة</span>}
          </p>
        </div>
      )}
    </div>
  )
}

// ── Assessment Attempt Card ────────────────────────────────────────────────────

function AttemptCard({ attempt }: { attempt: ParentAssessmentScore }) {
  const [expanded, setExpanded] = useState(false)
  const isExam = attempt.type === 'EXAM'
  const scoreable = attempt.total_scoreable
  const hasScores = scoreable > 0

  return (
    <div className={`rounded-2xl border bg-card shadow-sm overflow-hidden transition-colors ${
      isExam ? 'border-gold/30' : 'border-astral/20'
    }`}>
      {/* Header row — always visible */}
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center gap-4 p-4 hover:bg-accent/40 transition-colors cursor-pointer text-right"
      >
        {/* Score ring */}
        {hasScores ? (
          <ScoreRing pct={attempt.score_pct} size={56} />
        ) : (
          <div className="w-14 h-14 rounded-full bg-accent/60 flex items-center justify-center flex-shrink-0">
            <FileText className="w-6 h-6 text-muted-foreground" />
          </div>
        )}

        {/* Info */}
        <div className="flex-1 min-w-0 text-right">
          <div className="flex items-center gap-2 flex-wrap mb-0.5">
            <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
              isExam ? 'bg-gold/15 text-gold' : 'bg-astral/15 text-astral'
            }`}>
              {isExam ? 'امتحان' : 'كويز'}
            </span>
            <p className="text-sm font-bold text-foreground truncate">{attempt.title}</p>
          </div>
          <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
            <span>
              {new Date(attempt.submitted_at).toLocaleDateString('ar-EG', {
                year: 'numeric', month: 'long', day: 'numeric',
              })}
            </span>
            <span>
              {new Date(attempt.submitted_at).toLocaleTimeString('ar-EG', {
                hour: '2-digit', minute: '2-digit',
              })}
            </span>
            {attempt.duration_seconds > 0 && (
              <span className="flex items-center gap-1">
                <Timer className="w-3 h-3" />
                {Math.round(attempt.duration_seconds / 60)} دقيقة
              </span>
            )}
          </div>
        </div>

        {/* Score numbers */}
        <div className="flex-shrink-0 text-left space-y-0.5">
          {hasScores && (
            <>
              <p className="text-lg font-bold text-foreground tabular-nums">
                {attempt.score}<span className="text-muted-foreground text-sm">/{scoreable}</span>
              </p>
              <p className={`text-xs font-bold ${
                attempt.score_pct >= 70
                  ? 'text-emerald-400'
                  : attempt.score_pct >= 50
                    ? 'text-gold'
                    : 'text-red-400'
              }`}>
                {attempt.score_pct >= 70 ? 'ممتاز' : attempt.score_pct >= 50 ? 'جيد' : 'ضعيف'}
              </p>
            </>
          )}
          {/* Expand toggle */}
          {attempt.answers.length > 0 && (
            <div className={`flex items-center gap-1 text-[10px] mt-1 ${
              expanded ? 'text-gold' : 'text-muted-foreground'
            }`}>
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              {expanded ? 'إخفاء' : 'تفاصيل'}
            </div>
          )}
        </div>
      </button>

      {/* Expanded: question breakdown */}
      {expanded && attempt.answers.length > 0 && (
        <div className="border-t border-border p-4 space-y-3 bg-background/40">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
            مراجعة إجابات الطالب ({attempt.answers.length} سؤال)
          </p>
          {attempt.answers.map((qa, i) => (
            <QuestionReview key={qa.id} qa={qa} idx={i} />
          ))}
        </div>
      )}
    </div>
  )
}

// ── Assessment Panel ──────────────────────────────────────────────────────────

function AssessmentPanel({ scores }: { scores: ParentAssessmentScore[] }) {
  const [filter, setFilter] = useState<'ALL' | 'EXAM' | 'QUIZ'>('ALL')

  const filtered = scores.filter(s => filter === 'ALL' || s.type === filter)

  const examCount = scores.filter(s => s.type === 'EXAM').length
  const quizCount = scores.filter(s => s.type === 'QUIZ').length
  const avgPct = scores.filter(s => s.total_scoreable > 0).length > 0
    ? Math.round(
        scores.filter(s => s.total_scoreable > 0).reduce((a, s) => a + s.score_pct, 0) /
        scores.filter(s => s.total_scoreable > 0).length
      )
    : null

  return (
    <div className="space-y-4">
      {/* Summary strip */}
      {scores.length > 0 && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 bg-card border border-border rounded-xl px-4 py-2.5 text-sm shadow-sm">
            <FileText className="w-4 h-4 text-gold" />
            <span className="text-muted-foreground">إجمالي:</span>
            <span className="font-bold text-foreground">{scores.length}</span>
          </div>
          {examCount > 0 && (
            <div className="flex items-center gap-2 bg-card border border-gold/30 rounded-xl px-4 py-2.5 text-sm shadow-sm">
              <span className="text-muted-foreground">امتحانات:</span>
              <span className="font-bold text-gold">{examCount}</span>
            </div>
          )}
          {quizCount > 0 && (
            <div className="flex items-center gap-2 bg-card border border-astral/30 rounded-xl px-4 py-2.5 text-sm shadow-sm">
              <span className="text-muted-foreground">كويزات:</span>
              <span className="font-bold text-astral">{quizCount}</span>
            </div>
          )}
          {avgPct !== null && (
            <div className={`flex items-center gap-2 bg-card border rounded-xl px-4 py-2.5 text-sm shadow-sm ${
              avgPct >= 70 ? 'border-emerald-500/30' : avgPct >= 50 ? 'border-gold/30' : 'border-red-400/30'
            }`}>
              <span className="text-muted-foreground">متوسط الدرجات:</span>
              <span className={`font-bold ${
                avgPct >= 70 ? 'text-emerald-400' : avgPct >= 50 ? 'text-gold' : 'text-red-400'
              }`}>{avgPct}%</span>
            </div>
          )}

          {/* Filter tabs */}
          <div className="mr-auto flex gap-1">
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
                {f === 'ALL' ? 'الكل' : f === 'EXAM' ? 'امتحانات' : 'كويزات'}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Attempt cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground">
          <FileText className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p className="font-medium">لم يؤدِّ الطالب أي اختبار بعد</p>
          <p className="text-xs mt-1">ستظهر النتائج هنا فور تسليم أول اختبار</p>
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
  const max = Math.max(...data.map(d => d.event_count), 1)
  const hasData = data.some(d => d.event_count > 0)

  // Show only 6am–midnight for cleaner display
  const daytime = data.filter(d => d.hour >= 6)

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <p className="text-sm font-bold text-foreground flex items-center gap-2 mb-4">
        <Clock className="w-4 h-4 text-gold" /> أكثر أوقات النشاط (آخر 30 يوم)
      </p>

      {!hasData ? (
        <p className="text-xs text-muted-foreground text-center py-6">لا توجد بيانات كافية بعد</p>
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
                  title={`${formatHour(hour)}: ${event_count} حدث`}
                />
              </div>
            )
          })}
        </div>
      )}

      {hasData && (
        <div className="flex items-center justify-between mt-2 text-[10px] text-muted-foreground">
          <span>٦ ص</span>
          <span>١٢ م</span>
          <span>٦ م</span>
          <span>١٢ ص</span>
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
  return (
    <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
      <User className="w-12 h-12 mb-4 opacity-30" />
      <p className="font-medium text-foreground">لا يوجد طلاب مرتبطون بحسابك</p>
      <p className="text-sm mt-1">يظهر الطالب هنا عند التسجيل برقم هاتفك</p>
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

export default function ParentDashboard() {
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
            لوحة متابعة ولي الأمر
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            تابع مسيرة أبنائك الدراسية بشكل تفصيلي
          </p>
        </div>
      </div>

      {isLoading && <Skeleton />}

      {isError && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <AlertCircle className="w-10 h-10 mb-3 opacity-40" />
          <p className="font-medium">حدث خطأ في تحميل البيانات</p>
          <p className="text-sm mt-1">حاول تحديث الصفحة</p>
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
                  label="آخر دخول"
                  value={student.last_login ? formatRelativeTime(student.last_login) : 'لا يوجد'}
                  sub={student.last_login
                    ? new Date(student.last_login).toLocaleDateString('ar-EG')
                    : undefined}
                />
                <StatCard
                  icon={BarChart2}
                  label="إجمالي الجلسات"
                  value={student.total_sessions}
                  sub="جلسة دراسية"
                />
                <StatCard
                  icon={BookOpen}
                  label="الكورسات المزارة"
                  value={student.courses_count}
                  sub="كورس"
                />
                <StatCard
                  icon={Timer}
                  label="وقت المشاهدة"
                  value={formatWatchTime(student.total_watch_time_minutes)}
                  sub="إجمالي"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                <StatCard
                  icon={CheckCircle2}
                  label="محاضرات مشاهدة"
                  value={student.lectures_watched}
                  sub="محاضرة"
                />
                <StatCard
                  icon={XCircle}
                  label="محاضرات لم تُشاهَد"
                  value={student.lectures_not_watched}
                  sub="محاضرة متبقية"
                  accent
                />
                <StatCard
                  icon={Play}
                  label="إجمالي المحاضرات"
                  value={student.lectures_total}
                  sub="في الكورسات المزارة"
                />
                <StatCard
                  icon={Timer}
                  label="متوسط الجلسة"
                  value={student.avg_session_duration_minutes > 0
                    ? `${student.avg_session_duration_minutes} د`
                    : '—'}
                  sub="في كل جلسة"
                />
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
                    <BookOpen className="w-4 h-4 text-gold" /> تقدم الكورسات
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {student.course_progress.map((c) => (
                      <CourseProgressCard key={c.course_id} course={c} />
                    ))}
                  </div>
                </section>
              )}

              {/* Weekly chart */}
              <div className="mb-6">
                <WeeklyActivityChart data={student.weekly_activity} />
              </div>

              {/* Hourly heatmap */}
              {student.activity_by_hour.some(d => d.event_count > 0) && (
                <div className="mb-6">
                  <HourlyActivity data={student.activity_by_hour} />
                </div>
              )}

              {/* Assessment results — full-width, prominent */}
              <section>
                <h2 className="text-sm font-bold text-foreground flex items-center gap-2 mb-4">
                  <FileText className="w-4 h-4 text-gold" /> نتائج الاختبارات والامتحانات
                </h2>
                <AssessmentPanel scores={student.assessment_scores} />
              </section>

              {/* All zeroes empty state */}
              {student.total_sessions === 0 && student.courses_count === 0 && student.assessment_scores.length === 0 && (
                <div className="rounded-2xl border border-dashed border-border p-10 text-center text-muted-foreground">
                  <BarChart2 className="w-10 h-10 mx-auto mb-3 opacity-30" />
                  <p className="font-medium">لم يسجّل الطالب أي نشاط حتى الآن</p>
                  <p className="text-xs mt-1">ستظهر الإحصاءات بعد أول تسجيل دخول للطالب</p>
                </div>
              )}
            </>
          )}
        </>
      )}
    </DashboardLayout>
  )
}
