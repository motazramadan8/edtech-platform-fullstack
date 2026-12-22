/** The drawn parts of the Speaking answer (screen 60/62 of the AI Speaking Reviewer boards). Presentation only. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Info, Mic, Pause, Play, Square } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/kit'
import { criterionRows, markWords, pointsPct, pointsText } from '@/lib/speaking'
import type { SpeakingRecording } from '@/services/speakingApi'

/** Fixed bar heights (px) of the board's waveform: a calm pseudo-wave, not the audio itself. */
const BARS = Array.from({ length: 64 }, (_, i) => 6 + ((i * 17 + (i >> 2) * 11) % 31))

export function Waveform({ progress, level = 0 }: { progress: number; level?: number }) {
  const filled = Math.round(Math.max(0, Math.min(1, progress)) * BARS.length)
  return (
    <div dir="ltr" aria-hidden="true" className="flex h-10 items-center gap-[3px] overflow-hidden">
      {BARS.map((h, i) => {
        const live = i < filled && i >= filled - 6 && level > 0
        return (
          <span key={i} style={live ? { height: Math.min(40, h * (0.6 + level)) } : { height: h }}
            className={cn('w-[3px] flex-none rounded-[2px]', i < filled ? 'bg-ui-primary-ink' : 'bg-ui-line')} />
        )
      })}
    </div>
  )
}

export function RecorderRow({ action, progress, level, label, disabled = false }: {
  /** the round button */
  action: ReactNode
  progress: number
  level?: number
  label: string
  disabled?: boolean
}) {
  return (
    <div data-speaking-recorder className={cn('flex items-center gap-4 rounded-2xl bg-ui-sunken px-[18px] py-3.5', disabled && 'opacity-50')}>
      {action}
      <div className="min-w-0 flex-1"><Waveform progress={progress} level={level} /></div>
      <span dir="ltr" className="isolate flex-none text-[14px] font-semibold tabular-nums text-ui-ink">{label}</span>
    </div>
  )
}

const roundBase = 'flex h-12 w-12 flex-none cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary-ink disabled:cursor-not-allowed'

export function RoundButton({ kind, label, onClick, disabled }: { kind: 'mic' | 'stop' | 'play' | 'pause'; label: string; onClick?: () => void; disabled?: boolean }) {
  const Icon = { mic: Mic, stop: Square, play: Play, pause: Pause }[kind]
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className={cn(roundBase, kind === 'stop' ? 'bg-ui-bad text-ui-card' : kind === 'mic' && disabled ? 'bg-ui-line text-ui-ink-muted' : 'bg-ui-primary text-ui-on-primary')}>
      <Icon aria-hidden="true" className={cn('h-[18px] w-[18px]', kind === 'play' && 'ltr:translate-x-px rtl:-translate-x-px')} />
    </button>
  )
}

export function StatusChip({ tone, children }: { tone: 'bad' | 'warn' | 'good'; children: ReactNode }) {
  const cls = { bad: 'bg-ui-bad-bg text-ui-bad', warn: 'bg-ui-warn-bg text-ui-warn', good: 'bg-ui-good-bg text-ui-good' }[tone]
  return (
    <span data-speaking-status className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[12px] font-semibold', cls)}>
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />{children}
    </span>
  )
}

/** Friendly notice in the recorder's place (no microphone, no MediaRecorder, permission refused, a crash). */
export function RecorderNotice({ message }: { message: string }) {
  return (
    <div role="status" data-speaking-notice className="flex items-center gap-3 rounded-2xl bg-ui-sunken px-[18px] py-4 text-[14px] leading-relaxed text-ui-ink-soft">
      <Info aria-hidden="true" className="h-5 w-5 flex-none text-ui-ink-muted" />
      <span>{message}</span>
    </div>
  )
}

export function Pending() {
  const { t } = useTranslation()
  return (
    <div role="status" data-speaking-pending className="flex items-center gap-3.5 rounded-2xl bg-ui-sunken p-[18px]">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
        aria-hidden="true" className="flex-none animate-spin text-ui-primary-ink motion-reduce:animate-none"><path d="M12 3a9 9 0 1 0 9 9" /></svg>
      <div className="flex flex-col gap-[3px]">
        <span className="text-[15px] font-bold text-ui-ink">{t('speaking.pendingTitle')}</span>
        <span className="text-[13.5px] leading-relaxed text-ui-ink-soft">{t('speaking.pendingBody')}</span>
      </div>
    </div>
  )
}

const CRITERION_KEY: Record<string, string> = { accuracy: 'speaking.criteria.accuracy', fluency: 'speaking.criteria.fluency', completeness: 'speaking.criteria.completeness' }

export function ResultView({ recording, caps, referenceText, isRtl, children }: {
  recording: SpeakingRecording
  /** the question's points per criterion, when known: gives each row its bar and maximum */
  caps?: Record<string, string | number>
  referenceText: string
  isRtl: boolean
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const rows = criterionRows(recording.points, caps)
  const words = markWords(referenceText, recording.word_errors)
  const hasErrors = words.some((w) => w.bad)
  return (
    <div data-speaking-result className="flex flex-col gap-4">
      <div className="grid gap-x-7 gap-y-3 sm:grid-cols-[minmax(0,1fr)_150px] sm:items-center">
        <div className="flex flex-col">
          {rows.map((c) => (
            <div key={c.key} className={cn('grid min-h-9 items-center gap-x-3.5',
              c.max !== null ? 'grid-cols-[96px_minmax(0,1fr)_48px] sm:grid-cols-[110px_minmax(0,1fr)_48px]' : 'grid-cols-[minmax(0,1fr)_auto]')}>
              <span className="text-[13.5px] text-ui-ink-soft">{t(CRITERION_KEY[c.key])}</span>
              {c.max !== null && (
                <span role="progressbar" aria-label={t(CRITERION_KEY[c.key])} aria-valuemin={0} aria-valuemax={c.max} aria-valuenow={c.points}
                  className="block h-2 w-full overflow-hidden rounded-lg bg-ui-line">
                  <span className="block h-2 rounded-lg bg-ui-primary-ink" style={{ width: `${pointsPct(c.points, c.max)}%` }} />
                </span>
              )}
              <span className="text-end"><span dir="ltr" className="isolate text-[13.5px] font-semibold tabular-nums text-ui-ink">
                {pointsText(c.points)}{c.max !== null ? `/${pointsText(c.max)}` : ''}</span></span>
            </div>
          ))}
        </div>
        <div className="flex flex-col items-center gap-0.5 border-ui-line sm:border-s">
          <span className="text-[12.5px] text-ui-ink-muted">{t('speaking.score')}</span>
          <span dir="ltr" data-speaking-score className="isolate font-ui-display text-[34px] font-bold tabular-nums text-ui-ink">
            {pointsText(Number(recording.total_points))}/{pointsText(Number(recording.max_points))}</span>
        </div>
      </div>
      {hasErrors && (
        <div className="flex flex-col gap-1.5 border-t border-ui-line pt-3.5">
          <span className="text-[12.5px] text-ui-ink-muted">{t('speaking.wordsToPractise')}</span>
          <span dir={isRtl ? 'rtl' : 'ltr'} className="isolate block text-[20px] leading-[1.7] text-ui-ink">
            {words.map((w, i) => (
              <span key={i}>
                {i > 0 && ' '}
                <span className={w.bad ? 'font-semibold text-ui-bad underline decoration-dotted underline-offset-[5px]' : undefined}>{w.word}</span>
              </span>
            ))}
          </span>
        </div>
      )}
      {recording.evaluation && (
        <p dir="rtl" lang="ar" data-speaking-evaluation className="m-0 rounded-xl bg-ui-sunken px-4 py-3.5 text-[14.5px] leading-[1.9] text-ui-ink">{recording.evaluation}</p>
      )}
      {children}
    </div>
  )
}

export function HintRow({ hint, children }: { hint: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-3">
      <span className="text-[12.5px] text-ui-ink-muted">{hint}</span>
      <span className="ms-auto flex gap-2.5">{children}</span>
    </div>
  )
}

export const ActionButton = ({ className, ...p }: React.ComponentProps<typeof Button>) =>
  <Button {...p} className={cn('h-[42px] min-h-[42px] rounded-xl px-4 text-[14px]', className)} />

