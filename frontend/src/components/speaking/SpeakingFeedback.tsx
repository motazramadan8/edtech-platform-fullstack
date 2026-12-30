/**
 * The AI's whole feedback on a Speaking answer: the points per criterion, what the student said with the wrong words in
 * red (tap, hover or focus one for its explanation), and the full Arabic comment. Used right after the review (exam
 * page) and in the results of the student and the parent, in both designs. Presentation only.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { criterionRows, markTranscript, pointsPct, pointsText, wordErrorKey } from '@/lib/speaking'
import type { SpeakingWordError } from '@/services/speakingApi'
import type { SpeakingPauses } from '@/types/api'
import { PauseCheck } from './PauseCheck'

export function CriterionRows({ points, caps }: { points?: Record<string, string | undefined>; caps?: Record<string, string | number> }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col">
      {criterionRows(points, caps).map((c) => {
        const label = t(`speaking.criteria.${c.key}`)
        return (
          <div key={c.key} className={cn('grid min-h-9 items-center gap-x-3.5',
            c.max !== null ? 'grid-cols-[96px_minmax(0,1fr)_48px] sm:grid-cols-[110px_minmax(0,1fr)_48px]' : 'grid-cols-[minmax(0,1fr)_auto]')}>
            <span className="text-[13.5px] text-ui-ink-soft">{label}</span>
            {c.max !== null && (
              <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={c.max} aria-valuenow={c.points}
                className="block h-2 w-full overflow-hidden rounded-lg bg-ui-line">
                <span className="block h-2 rounded-lg bg-ui-primary-ink" style={{ width: `${pointsPct(c.points, c.max)}%` }} />
              </span>
            )}
            <span className="text-end"><span dir="ltr" className="isolate text-[13.5px] font-semibold tabular-nums text-ui-ink">
              {pointsText(c.points)}{c.max !== null ? `/${pointsText(c.max)}` : ''}</span></span>
          </div>
        )
      })}
    </div>
  )
}

/** What the student said, the wrong words red. A word they left out stands in its place, struck through. */
export function MarkedTranscript({ referenceText = '', transcript = '', errors, large = false }: {
  referenceText?: string
  transcript?: string
  errors?: SpeakingWordError[]
  large?: boolean
}) {
  const { t } = useTranslation()
  const panel = useId()
  const [open, setOpen] = useState<number | null>(null)
  const words = markTranscript(referenceText, transcript, errors)
  if (!words.length) return null
  const shown = open !== null ? words[open] : undefined
  return (
    <div data-speaking-transcript className="flex flex-col gap-1.5">
      <span className="text-[12.5px] text-ui-ink-muted">{t(transcript.trim() ? 'speaking.heard' : 'speaking.wordsToPractise')}</span>
      <p dir="auto" className={cn('isolate m-0 leading-[1.9] text-ui-ink', large ? 'text-[20px]' : 'text-[17px]')}>
        {words.map((w, i) => (
          <span key={i}>
            {i > 0 && ' '}
            {w.error ? (
              <button type="button" data-wrong-word aria-expanded={open === i} aria-controls={panel}
                onClick={() => setOpen(i)} onMouseEnter={() => setOpen(i)} onFocus={() => setOpen(i)}
                className={cn('cursor-pointer rounded-md border-0 bg-transparent px-0.5 font-semibold text-ui-bad underline decoration-dotted underline-offset-[5px] focus-visible:outline-2 focus-visible:outline-ui-primary-ink',
                  w.missing && 'line-through decoration-solid', open === i && 'bg-ui-bad-bg')}>{w.word}</button>
            ) : w.word}
          </span>
        ))}
      </p>
      {words.some((w) => w.error) && (
        <p id={panel} role="status" data-word-explanation
          className={cn('m-0 rounded-xl px-3.5 py-2.5 text-[13.5px] leading-[1.8]', shown?.error ? 'bg-ui-bad-bg text-ui-ink' : 'bg-ui-sunken text-ui-ink-soft')}>
          {shown?.error ? (
            <><bdi className="font-bold text-ui-bad">{shown.word}</bdi>{': '}<span dir="auto">{shown.error.explanation || t(wordErrorKey(shown.error.type))}</span></>
          ) : t('speaking.tapWord')}
        </p>
      )}
    </div>
  )
}

/** The AI's comment, whole. */
export function Evaluation({ text }: { text?: string }) {
  if (!text) return null
  return <p dir="auto" data-speaking-evaluation className="m-0 whitespace-pre-wrap rounded-xl bg-ui-sunken px-4 py-3.5 text-[14.5px] leading-[1.9] text-ui-ink">{text}</p>
}

/** The block of one answer in the results. */
export function SpeakingFeedback({ speaking }: {
  speaking: { points?: Record<string, string | undefined>; max_points?: Record<string, string | number>; evaluation?: string
    transcript?: string; reference_text?: string; word_errors?: SpeakingWordError[]; pauses?: SpeakingPauses }
}) {
  const { t } = useTranslation()
  const scored = criterionRows(speaking.points, speaking.max_points).length > 0
  if (!scored && !speaking.evaluation && !speaking.transcript) return null
  return (
    <section data-speaking-feedback aria-label={t('results.aiEvaluation')} className="flex flex-col gap-3.5 rounded-xl bg-ui-card px-4 py-3.5 shadow-ui-card">
      <p className="m-0 text-[12px] font-bold text-ui-ink-muted">{t('results.aiEvaluation')}</p>
      {scored && <CriterionRows points={speaking.points} caps={speaking.max_points} />}
      <MarkedTranscript referenceText={speaking.reference_text} transcript={speaking.transcript} errors={speaking.word_errors} />
      <PauseCheck pauses={speaking.pauses} />
      <Evaluation text={speaking.evaluation} />
    </section>
  )
}
