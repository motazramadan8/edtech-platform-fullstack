import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Clock3, Loader2, RotateCcw, XCircle } from 'lucide-react'
import { QuestionPhoto } from '@/components/QuestionPhoto'
import type { CheckpointVerdict, LectureCheckpoint } from '@/services/interactiveApi'

export type SubmitResult = { ok: true; verdict: CheckpointVerdict } | { ok: false; status: number }

/**
 * The in-video question. There is no skip or close button: the only ways out are a verdict that completes the
 * question ("Continue"), under `retry` answering again, or the server refusing the answer outright (403 / 404:
 * this viewer cannot answer it, or it was removed): then the box says so and "Continue" releases it for this
 * viewing only. The correct answer is never known here before the server's verdict (the payload carries none).
 */
export function CheckpointOverlay({ checkpoint, onSubmit, onDone, renewPhoto }: {
  checkpoint: LectureCheckpoint
  /** a fresh link for the question's photo: the one in the list may have ended by now */
  renewPhoto?: () => Promise<string | null | undefined>
  onSubmit: (answer: { selected_choice_ids: number[]; text_answer: string }) => Promise<SubmitResult>
  onDone: (how?: { unavailable: true }) => void
}) {
  const { t, i18n } = useTranslation()
  const q = checkpoint.question
  const multi = q.question_type === 'MULTI_SELECT'
  const short = q.question_type === 'SHORT_ANSWER'
  const [selected, setSelected] = useState<number[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [verdict, setVerdict] = useState<CheckpointVerdict | null>(null)
  const [unavailable, setUnavailable] = useState(false)

  const limit = multi ? q.max_selections ?? q.choices.length : 1
  const canSubmit = !busy && !unavailable && (short ? text.trim().length > 0 : selected.length > 0)

  function toggle(id: number) {
    if (verdict) return
    if (!multi) { setSelected([id]); return }
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= limit ? s : [...s, id]))
  }

  async function submit() {
    setBusy(true)
    setError(null)
    const result = await onSubmit({ selected_choice_ids: short ? [] : selected, text_answer: short ? text : '' })
    setBusy(false)
    if (result.ok) { setVerdict(result.verdict); return }
    if (result.status === 409) { onDone(); return } // already completed (another tab): move on
    if (result.status === 403 || result.status === 404) { setUnavailable(true); return } // never stuck behind it
    setError(result.status === 429 ? t('interactive.tooMany') : t('interactive.submitError'))
  }

  function retry() {
    setVerdict(null)
    setSelected([])
    setText('')
  }

  const reveal = new Set(verdict?.correct_choice_ids ?? [])
  const wrongRetry = verdict?.verdict === 'wrong' && !verdict.completed

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={`checkpoint-${checkpoint.id}`}
      dir={i18n.dir()} // the player itself is dir="ltr"; the question follows the page language
      className="w-full max-w-lg rounded-2xl border border-border bg-card p-4 text-start text-foreground shadow-2xl sm:p-5"
    >
      <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-gold">{t('interactive.questionLabel')}</p>
      <h2 id={`checkpoint-${checkpoint.id}`} dir="auto" className="mb-3 text-base font-bold leading-snug sm:text-lg">{q.text}</h2>
      {q.image && <QuestionPhoto src={q.image} alt={q.image_alt || t('quiz.questionImage')} className="mb-3 max-h-40 w-full rounded-xl object-contain" renew={renewPhoto} />}

      {short ? (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={!!verdict || unavailable}
          rows={3}
          dir="auto"
          maxLength={5000}
          aria-label={t('interactive.yourAnswer')}
          placeholder={t('interactive.yourAnswer')}
          className="w-full rounded-xl border border-border bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-gold"
        />
      ) : (
        <div role={multi ? 'group' : 'radiogroup'} className="space-y-2">
          {multi && <p className="text-xs text-muted-foreground">{t('interactive.chooseUpTo', { count: limit })}</p>}
          {q.choices.map((c) => {
            const picked = selected.includes(c.id)
            const isAnswer = reveal.has(c.id)
            return (
              <button
                key={c.id}
                type="button"
                role={multi ? 'checkbox' : 'radio'}
                aria-checked={picked}
                disabled={!!verdict || unavailable}
                onClick={() => toggle(c.id)}
                className={`flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-start text-sm transition-colors disabled:cursor-default ${
                  isAnswer ? 'border-emerald-500 bg-emerald-500/10'
                    : picked ? 'border-gold bg-gold/10' : 'border-border hover:bg-accent'
                }`}
              >
                <span className={`flex h-4 w-4 flex-shrink-0 items-center justify-center border ${multi ? 'rounded' : 'rounded-full'} ${picked ? 'border-gold bg-gold' : 'border-muted-foreground'}`} />
                <span dir="auto" className="flex-1 text-start">{c.text}</span>
                {isAnswer && <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-label={t('interactive.correctAnswer')} />}
              </button>
            )
          })}
        </div>
      )}

      {verdict && (
        <div
          role="status"
          className={`mt-4 flex items-start gap-2 rounded-xl p-3 text-sm ${
            verdict.verdict === 'correct' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : verdict.verdict === 'pending_review' ? 'bg-astral/10 text-foreground' : 'bg-red-500/10 text-red-700 dark:text-red-300'
          }`}
        >
          {verdict.verdict === 'correct' ? <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" />
            : verdict.verdict === 'pending_review' ? <Clock3 className="mt-0.5 h-4 w-4 flex-shrink-0" />
              : <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />}
          <div>
            <p className="font-semibold">
              {verdict.verdict === 'correct' ? t('interactive.correct')
                : verdict.verdict === 'pending_review' ? t('interactive.pendingReview')
                  : wrongRetry ? t('interactive.wrongRetry') : t('interactive.wrong')}
            </p>
            {verdict.feedback && <p dir="auto" className="mt-1 whitespace-pre-line">{verdict.feedback}</p>}
          </div>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      {unavailable && <p role="alert" className="mt-3 text-sm text-muted-foreground">{t('interactive.unavailable')}</p>}

      <div className="mt-4 flex justify-end gap-2">
        {unavailable && (
          <button type="button" onClick={() => onDone({ unavailable: true })} className="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
            {t('interactive.continue')}
          </button>
        )}
        {!verdict && !unavailable && (
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {t('interactive.submit')}
          </button>
        )}
        {wrongRetry && (
          <button type="button" onClick={retry} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
            <RotateCcw className="h-4 w-4" /> {t('interactive.tryAgain')}
          </button>
        )}
        {verdict && verdict.completed && (
          <button type="button" onClick={() => onDone()} className="cursor-pointer rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
            {t('interactive.continue')}
          </button>
        )}
      </div>
    </div>
  )
}
