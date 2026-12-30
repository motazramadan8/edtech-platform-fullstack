/**
 * "Rhythm and pauses" on a marked Speaking answer (board 68): the sentence with the teacher's marks, each ticked or
 * flagged, and one line of advice for each. A mark that could not be judged (the end of the last word) is left out. Drawn only when the server sends `pauses` (flag pronunciation_reference).
 */
import { Trans, useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import type { GuideMark, SpeakingPauses } from '@/types/api'

const SIGN: Record<GuideMark, string> = { short_pause: '|', long_pause: '‖', link: '‿', end: '•' }
const TONE = { good: 'bg-ui-good-bg text-ui-good', warn: 'bg-ui-warn-bg text-ui-warn' }
const MISSED: Record<GuideMark, string> = { short_pause: 'missedShort', long_pause: 'missedLong', end: 'missedEnd', link: 'broke' }
const KEPT: Record<GuideMark, string> = { short_pause: 'paused', long_pause: 'paused', end: 'stopped', link: 'joined' }

const bare = (word = '') => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

export function PauseCheck({ pauses }: { pauses?: SpeakingPauses }) {
  const { t } = useTranslation()
  if (!pauses) return null
  const judged = pauses.marks.filter((m) => m.ok !== null)
  const marks = new Map(judged.map((m) => [m.after, m]))
  if (!judged.length) return null
  const right = judged.filter((m) => m.ok).length
  return (
    <div data-pause-check className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <h3 className="m-0 text-[15px] font-bold text-ui-ink">{t('speaking.pauses.title')}</h3>
        <span data-pause-score className="text-[13px] text-ui-ink-muted">{t('speaking.pauses.right', { count: right, total: judged.length })}</span>
      </div>
      <p dir="auto" className="m-0 flex flex-wrap items-center gap-[7px] rounded-[14px] bg-ui-sunken p-4 text-[20px] leading-[1.8] text-ui-ink">
        {pauses.words.map((w, i) => {
          const m = marks.get(i)
          return (
            <span key={i} className="contents">
              <span>{w}</span>
              {m && (
                <span data-pause-mark={m.ok ? 'good' : 'warn'} aria-hidden="true"
                  className={cn('inline-flex h-[26px] items-center gap-[5px] rounded-full px-2 text-[15px] font-bold leading-none', TONE[m.ok ? 'good' : 'warn'])}>
                  <span>{SIGN[m.mark]}</span>
                  <span>{m.ok ? '✓' : '!'}</span>
                </span>
              )}
            </span>
          )
        })}
      </p>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {judged.map((m) => {
          const word = bare(pauses.words[m.after])
          const next = bare(pauses.words[m.after + 1])
          return (
            <li key={m.after} className="flex items-start gap-2.5 text-[13.5px] leading-[1.7] text-ui-ink">
              <span role="img" aria-label={t(m.ok ? 'speaking.pauses.correct' : 'speaking.pauses.needsWork')}
                className={cn('inline-flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full text-[13px] font-bold', TONE[m.ok ? 'good' : 'warn'])}>
                {m.ok ? '✓' : '!'}
              </span>
              <span className="min-w-0 flex-1">
                <Trans i18nKey={`speaking.pauses.${(m.ok ? KEPT : MISSED)[m.mark]}`} values={{ word, next, joinedWords: `${word}‿${next}` }}
                  components={{ b: <bdi dir="ltr" className="font-bold" /> }} />
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
