/**
 * How the sentence is read well, before the student records it (board 67): the teacher's marks between the words, notes on
 * single words, and the model audio. Drawn only when the server sends a guide (flag pronunciation_reference).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Play } from 'lucide-react'
import { cn } from '@/lib/utils'
import { clock } from '@/lib/speaking'
import type { GuideMark, GuideNote, PronunciationGuide } from '@/types/api'
import { RoundButton, Waveform } from './SpeakingParts'

const SIGN: Record<GuideMark, string> = { short_pause: '|', long_pause: '‖', link: '‿', end: '•' }
const TONE: Record<GuideMark, string> = {
  short_pause: 'bg-ui-tint-primary text-ui-primary-ink', long_pause: 'bg-ui-tint-primary text-ui-primary-ink',
  link: 'bg-ui-good-bg text-ui-good', end: 'bg-ui-sunken text-ui-ink',
}
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary-ink'
const STRESS = 'underline decoration-ui-warn decoration-[3px]'

const bare = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
const splitWords = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w))

function Sign({ mark, small, label }: { mark: GuideMark; small?: boolean; label?: string }) {
  return (
    <span role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      className={cn('inline-flex items-center justify-center rounded-[7px] px-1 font-bold leading-none', TONE[mark],
        small ? 'h-5 min-w-4 text-[13px]' : 'h-[27px] min-w-6 text-[20px]')}>{SIGN[mark]}</span>
  )
}

/** The word as written, its stressed syllable underlined. */
function Stressed({ word, note }: { word: string; note: GuideNote }) {
  const parts = note.syllables ?? []
  const stressed = parts[note.stress ?? 0]
  const whole = word.toLowerCase().indexOf(parts.join('').toLowerCase())
  if (!stressed || whole < 0) return <>{word}</>
  const from = whole + parts.slice(0, note.stress ?? 0).join('').length
  return <>{word.slice(0, from)}<span className={cn(STRESS, 'underline-offset-[6px]')}>{word.slice(from, from + stressed.length)}</span>{word.slice(from + stressed.length)}</>
}

function Model({ url, seconds }: { url: string; seconds: number | null }) {
  const { t } = useTranslation()
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [now, setNow] = useState(0)
  const [rate, setRate] = useState(1)
  const [failed, setFailed] = useState(false)
  useEffect(() => { const el = audio.current; return () => el?.pause() }, [])
  const length = seconds ?? 0
  return (
    <div data-guide-audio className="flex flex-col gap-3 rounded-2xl border border-ui-line-strong p-[18px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[16px] font-bold text-ui-ink">{t('speaking.guide.listen')}</span>
        <span className="text-[13.5px] text-ui-ink-muted">{t('speaking.guide.teacherVoice')}</span>
      </div>
      <div className="flex items-center gap-3">
        <audio ref={audio} src={url} preload="none" className="hidden" onPlay={() => { setPlaying(true); setFailed(false) }} onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); setNow(0) }} onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} onError={() => { setPlaying(false); setFailed(true) }} />
        <RoundButton kind={playing ? 'pause' : 'play'} label={t(playing ? 'speaking.pause' : 'speaking.guide.play')}
          onClick={() => { const el = audio.current; if (!el) return; el.playbackRate = rate; if (el.paused) void el.play().catch(() => setPlaying(false)); else el.pause() }} />
        <div className="min-w-0 flex-1"><Waveform progress={length ? now / length : 0} /></div>
        <span dir="ltr" className="isolate flex-none text-[13px] font-medium tabular-nums text-ui-ink-soft">{clock(length)}</span>
      </div>
      <div dir="ltr" role="group" aria-label={t('speaking.guide.speed')} className="flex gap-1.5 rtl:justify-end">
        {[0.75, 1].map((r) => (
          <button key={r} type="button" aria-pressed={rate === r} onClick={() => { setRate(r); if (audio.current) audio.current.playbackRate = r }}
            className={cn('h-8 cursor-pointer rounded-lg border px-2.5 text-[13px] font-semibold', FOCUS,
              rate === r ? 'border-ui-primary-ink bg-ui-tint-primary text-ui-primary-ink' : 'border-ui-line-strong bg-ui-card text-ui-ink-soft')}>{r}x</button>
        ))}
      </div>
      {failed && <p role="alert" className="m-0 text-[13px] text-ui-bad">{t('speaking.guide.audioFailed')}</p>}
    </div>
  )
}

/** The teacher saying one word. */
function WordButton({ url, word }: { url: string; word: string }) {
  const { t } = useTranslation()
  const audio = useRef<HTMLAudioElement>(null)
  const [failed, setFailed] = useState(false)
  return (
    <>
      <audio ref={audio} src={url} preload="none" className="hidden" />
      <button type="button" aria-label={t('speaking.guide.playWord', { word })} title={t('speaking.guide.playWord', { word })}
        onClick={() => { const el = audio.current; if (!el) return; el.currentTime = 0; void el.play().then(() => setFailed(false), () => setFailed(true)) }}
        className={cn('grid h-[34px] w-[34px] flex-none cursor-pointer place-items-center rounded-full border border-ui-line-strong bg-ui-card text-ui-primary-ink', FOCUS)}>
        <Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
      </button>
      {failed && <span role="alert" className="text-[13px] text-ui-bad">{t('speaking.guide.audioFailed')}</span>}
    </>
  )
}

export function PronunciationGuideV2({ text, lang, rtl, guide }: { text: string; lang: string; rtl: boolean; guide: PronunciationGuide }) {
  const { t } = useTranslation()
  const words = splitWords(text)
  const marks = new Map(guide.rhythm.marks.map((m) => [m.after, m.mark]))
  const notes = new Map(guide.rhythm.notes.map((n) => [n.index, n]))
  const [open, setOpen] = useState<number | null>(null)
  const heard = (i: number) => guide.word_audio?.[bare(words[i]).toLowerCase()]
  const note = open === null ? undefined : notes.get(open)
  const sound = open === null || !words[open] ? undefined : heard(open)
  const tappable = words.some((_, i) => notes.has(i) || heard(i))
  const used = (Object.keys(SIGN) as GuideMark[]).filter((m) => guide.rhythm.marks.some((x) => x.mark === m))
  const legend = (key: string, sign: ReactNode, label: string) => (
    <li key={key} className="inline-flex items-center gap-1.5 whitespace-nowrap">{sign}<span>{label}</span></li>
  )
  return (
    <div data-pronunciation-guide className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 rounded-2xl border border-ui-line bg-ui-sunken px-4 pb-5 pt-7 sm:px-5">
        <p dir={rtl ? 'rtl' : 'ltr'} lang={lang} data-speaking-reference
          className="m-0 flex flex-wrap items-center justify-center gap-x-[9px] gap-y-1 text-center text-[24px] font-medium leading-[1.7] text-ui-ink sm:text-[30px]">
          {words.map((w, i) => {
            const n = notes.get(i)
            const m = marks.get(i)
            return (
              <span key={i} className="contents">
                {n || heard(i) ? (
                  <button type="button" data-guide-word aria-expanded={open === i} aria-label={t('speaking.guide.wordNote', { word: bare(w) })} onClick={() => setOpen(open === i ? null : i)}
                    className={cn('cursor-pointer border-0 border-b-2 border-dotted border-ui-ink-muted bg-transparent p-0 text-inherit [font:inherit]', FOCUS)}>{n ? <Stressed word={w} note={n} /> : w}</button>
                ) : <span>{w}</span>}
                {m && <Sign mark={m} label={t(`speaking.guide.mark.${m}`)} />}
              </span>
            )
          })}
        </p>
        {open !== null && words[open] && (note?.hint || note?.ipa || sound) && (
          <div role="status" data-guide-note className="flex flex-wrap items-center gap-3.5 self-center rounded-xl border border-ui-line-strong bg-ui-card px-3.5 py-2 shadow-ui">
            <bdi dir="ltr" className="text-[15px] font-bold text-ui-ink">{bare(words[open])}</bdi>
            {note?.hint && <bdi dir="ltr" className="text-[15px] font-semibold text-ui-ink-soft">{note.hint}</bdi>}
            {note?.ipa && <bdi dir="ltr" className="text-[14px] text-ui-ink-muted">/{note.ipa}/</bdi>}
            {sound && <WordButton key={sound.url} url={sound.url} word={bare(words[open])} />}
          </div>
        )}
        {(used.length > 0 || tappable) && (
          <ul className="m-0 flex list-none flex-wrap justify-center gap-x-[18px] gap-y-2.5 p-0 text-[13.5px] text-ui-ink-soft">
            {used.map((m) => legend(m, <Sign mark={m} small />, t(`speaking.guide.mark.${m}`)))}
            {guide.rhythm.notes.some((n) => n.syllables?.length) && legend('stress', <bdi dir="ltr" aria-hidden="true" className={cn(STRESS, 'font-semibold text-ui-ink underline-offset-4')}>ab</bdi>, t('speaking.guide.stress'))}
            {tappable && legend('note', <bdi dir="ltr" aria-hidden="true" className="border-b-2 border-dotted border-ui-ink-muted font-semibold text-ui-ink">ab</bdi>, t('speaking.guide.tapWord'))}
          </ul>
        )}
      </div>
      {guide.audio_url && <Model key={guide.audio_url} url={guide.audio_url} seconds={guide.audio_seconds} />}
    </div>
  )
}
