/**
 * Exam results as students and parents see them: teacher grade, review status, per-answer
 * teacher comments, shared teacher notes and topic strengths / weaknesses.
 * Used by the student "My results" page and the parent dashboard so both always match.
 */
import { CheckCircle, Clock, EyeOff, MessageSquareText, MinusCircle, StickyNote, TrendingDown, TrendingUp, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { uiLocale } from '@/lib/format'
import i18n from '@/i18n'
import type { AttemptAnswerRecord, FamilyNote, ReviewStatus, TopicAccuracy } from '@/types/api'

const isAr = () => i18n.language === 'ar'

export function ReviewStatusBadge({ status, pending = 0, byAi = false }: { status?: ReviewStatus; pending?: number; byAi?: boolean }) {
  const { t } = useTranslation()
  if (!status) return null
  if (status === 'PENDING') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-gold/15 text-gold">
        <Clock className="w-3 h-3" /> {t('results.waitingForTeacher', { count: pending || 1 })}
      </span>
    )
  }
  if (status === 'REVIEWED' && !byAi) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
        <CheckCircle className="w-3 h-3" /> {t('results.gradedByTeacher')}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-astral/15 text-astral">
      {t('results.autoGraded')}
    </span>
  )
}

export function TeacherFeedback({ text, by }: { text?: string | null; by?: string | null }) {
  const { t } = useTranslation()
  if (!text) return null
  return (
    <div className="rounded-xl border border-gold/30 bg-gold/5 px-4 py-3">
      <p className="text-[11px] font-bold text-gold flex items-center gap-1.5 mb-1">
        <MessageSquareText className="w-3.5 h-3.5" /> {by ? t('results.feedbackFrom', { name: by }) : t('results.teacherFeedback')}
      </p>
      <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap" dir="auto">{text}</p>
    </div>
  )
}

/** Every question of one attempt: the student's answer, correctness, teacher marks and comment. */
export function AnswerReviewList({ records }: { records: AttemptAnswerRecord[] }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-3">
      {records.map((qa, idx) => {
        const manual = qa.type === 'SHORT_ANSWER' || qa.type === 'REWRITE'
        const outcome = qa.outcome ?? (qa.is_correct === null ? 'pending' : qa.is_correct ? 'correct' : 'wrong')
        const tone = outcome === 'correct' ? 'border-emerald-500/30 bg-emerald-500/5'
          : outcome === 'partial' ? 'border-gold/30 bg-gold/5'
            : outcome === 'wrong' ? 'border-red-400/30 bg-red-400/5' : 'border-border'
        const Icon = outcome === 'correct' ? CheckCircle : outcome === 'wrong' ? XCircle : outcome === 'partial' ? MinusCircle : Clock
        const iconTone = outcome === 'correct' ? 'text-emerald-500' : outcome === 'wrong' ? 'text-red-400' : outcome === 'partial' ? 'text-gold' : 'text-muted-foreground'
        return (
          <div key={qa.id} className={`rounded-xl border p-4 space-y-3 ${tone}`}>
            <div className="flex items-start gap-2">
              <Icon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${iconTone}`} aria-hidden />
              <div className="flex-1 min-w-0">
                <span className="text-xs font-bold text-muted-foreground me-1">{t('results.qN', { n: idx + 1 })}</span>
                <span className="text-sm text-foreground leading-relaxed" dir="auto">{qa.text}</span>
              </div>
              {qa.marks && (
                <span className="text-xs font-bold tabular-nums text-foreground flex-shrink-0" dir="ltr">
                  {outcome === 'pending' ? '—' : Number(qa.marks_awarded ?? 0)}/{Number(qa.marks)}
                </span>
              )}
            </div>

            {!manual && qa.choices.length > 0 && (
              <div className="space-y-1.5 ps-6">
                {qa.choices.map((choice) => {
                  const selected = qa.selected_ids.includes(choice.id)
                  const correct = qa.correct_ids.includes(choice.id)
                  let cls = 'bg-accent/40 text-muted-foreground'
                  if (correct) cls = 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                  if (selected && !correct) cls = qa.answers_hidden ? 'bg-astral/15 text-foreground border border-astral/30' : 'bg-red-400/15 text-red-500 dark:text-red-400 border border-red-400/30'
                  return (
                    <div key={choice.id} className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium ${cls}`}>
                      <span dir="auto">{choice.text}</span>
                      {selected && <span className="ms-auto text-[10px] opacity-80">{t('results.yourAnswer')}</span>}
                      {correct && !selected && <span className="ms-auto text-[10px] opacity-80">{t('results.correctAnswer')}</span>}
                    </div>
                  )
                })}
                {qa.selected_ids.length === 0 && <p className="text-xs text-muted-foreground italic">{t('results.noAnswer')}</p>}
              </div>
            )}

            {manual && (
              <div className="ps-6">
                <p className="text-[10px] text-muted-foreground mb-1">{t('results.writtenAnswer')}</p>
                <p className="text-sm text-foreground bg-accent/60 px-3 py-2 rounded-lg whitespace-pre-wrap" dir="auto">
                  {qa.text_answer || <span className="italic text-muted-foreground">{t('results.noAnswer')}</span>}
                </p>
                {qa.needs_review && <p className="text-[11px] text-gold mt-2">{t('results.notGradedYet')}</p>}
              </div>
            )}

            {qa.speaking?.evaluation && (
              <div className="ps-6">
                <div className="rounded-lg bg-accent/60 px-3 py-2">
                  <p className="text-[10px] font-bold text-muted-foreground mb-0.5">{t('results.aiEvaluation')}</p>
                  <p className="text-xs text-foreground whitespace-pre-wrap" dir="auto">{qa.speaking.evaluation}</p>
                </div>
              </div>
            )}

            {qa.feedback && (
              <div className="ps-6">
                <div className="rounded-lg bg-gold/10 border border-gold/25 px-3 py-2">
                  <p className="text-[10px] font-bold text-gold mb-0.5">{t('results.teacherComment')}</p>
                  <p className="text-xs text-foreground whitespace-pre-wrap" dir="auto">{qa.feedback}</p>
                </div>
              </div>
            )}
          </div>
        )
      })}
      {records.some((r) => r.answers_hidden) && (
        <p className="text-[11px] text-muted-foreground flex items-center gap-1.5"><EyeOff className="w-3.5 h-3.5" /> {t('results.answersHidden')}</p>
      )}
    </div>
  )
}

export function TeacherNotesList({ notes, emptyText }: { notes: FamilyNote[]; emptyText: string }) {
  const { t } = useTranslation()
  if (!notes.length) return <p className="text-sm text-muted-foreground">{emptyText}</p>
  return (
    <div className="space-y-3">
      {notes.map((n) => {
        const cat = isAr() ? n.category_name_ar ?? n.category_name_en : n.category_name_en ?? n.category_name_ar
        return (
          <div key={n.id} className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <div className="flex items-center gap-2 flex-wrap mb-2">
              <StickyNote className="w-4 h-4 text-gold" aria-hidden />
              {cat && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-astral/15 text-astral">{cat}</span>}
              <span className="text-[11px] text-muted-foreground">
                {n.author_name ? `${n.author_name} · ` : ''}
                {new Date(n.created_at).toLocaleDateString(uiLocale(), { year: 'numeric', month: 'short', day: 'numeric' })}
              </span>
            </div>
            <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap" dir="auto">{n.body}</p>
          </div>
        )
      })}
      <p className="text-[11px] text-muted-foreground">{t('results.notesFromTeachers')}</p>
    </div>
  )
}

function TopicBars({ rows, tone }: { rows: TopicAccuracy[]; tone: 'good' | 'bad' }) {
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.topic} className="grid grid-cols-[minmax(0,1fr)_minmax(80px,1fr)_3rem] items-center gap-3">
          <span className="text-sm text-foreground truncate" title={r.topic}>{r.topic}</span>
          <div className="h-1.5 rounded-full bg-accent overflow-hidden" role="meter" aria-valuenow={Math.round(r.pct)} aria-valuemin={0} aria-valuemax={100} aria-label={r.topic}>
            <div className={`h-full rounded-full ${tone === 'good' ? 'bg-emerald-500' : 'bg-red-400'}`} style={{ width: `${Math.max(3, r.pct)}%` }} />
          </div>
          <span className="text-xs font-bold text-foreground text-end tabular-nums">{Math.round(r.pct)}%</span>
        </div>
      ))}
    </div>
  )
}

export function StrengthsWeaknesses({ strengths, weaknesses }: { strengths: TopicAccuracy[]; weaknesses: TopicAccuracy[] }) {
  const { t } = useTranslation()
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h3 className="text-sm font-bold text-red-500 dark:text-red-400 flex items-center gap-2 mb-3"><TrendingDown className="w-4 h-4" /> {t('results.needsWork')}</h3>
        {weaknesses.length ? <TopicBars rows={weaknesses} tone="bad" /> : <p className="text-sm text-muted-foreground">{t('results.noWeaknesses')}</p>}
      </div>
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h3 className="text-sm font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-2 mb-3"><TrendingUp className="w-4 h-4" /> {t('results.strongTopics')}</h3>
        {strengths.length ? <TopicBars rows={strengths} tone="good" /> : <p className="text-sm text-muted-foreground">{t('results.notEnoughData')}</p>}
      </div>
    </div>
  )
}
