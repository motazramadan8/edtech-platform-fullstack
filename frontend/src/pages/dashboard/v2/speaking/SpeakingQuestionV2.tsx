/**
 * A SPEAKING question in the redesigned exam (AI Speaking Reviewer, boards LMS-60 and LMS-62): the reference text,
 * a recorder (record, stop, listen, record again, 30 s cap), the upload to the LMS recordings endpoint, the
 * "under review" state with polling, and the result (points per criterion and the short Arabic evaluation). When
 * the student's minutes are used up the question is paused with the message (screen 62).
 *
 * Everything sits behind the `ai_speaking` feature: with it off this renders nothing and calls no API.
 */
import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Bookmark, BookmarkCheck, Clock, Languages, Sparkles } from 'lucide-react'
import { Card, Chip } from '@/components/kit'
import { cn } from '@/lib/utils'
import { useFeature } from '@/lib/features'
import { uiLocale } from '@/lib/format'
import { POLICY_KEY, capSeconds, clock, isRtlLanguage, EncodeError, encodeRecording, isExamSubmitted, lastTakeWhenFull, newTakeId, usedUpFrom } from '@/lib/speaking'
import {
  useGetSpeakingRecordingQuery, useGetSpeakingUsageQuery, useUploadSpeakingRecordingMutation, type SpeakingRecording,
} from '@/services/speakingApi'
import { currentLanguage } from '@/i18n'
import type { Question, SpeakingPolicy } from '@/types/api'
import type { ExamAnswer } from '../ExamV2'
import { RecorderBoundary } from './RecorderBoundary'
import { PronunciationGuideV2 } from './PronunciationGuideV2'
import { useRecorder } from './useRecorder'
import {
  ActionButton, HintRow, Pending, RecorderNotice, RecorderRow, ResultView, RoundButton, StatusChip,
} from './SpeakingParts'

interface Props {
  question: Question
  index: number
  answer: ExamAnswer | undefined
  marked: boolean
  onChange: (a: ExamAnswer) => void
  onMark: () => void
  onNext?: () => void
  /** the exam is submitted: the card only shows the answer (no recorder, no new attempt, no review mark) */
  submitted?: boolean
  /** called once per recording when its result is in (ready or failed) */
  onResult?: () => void
  /** minutes used up: the question cannot be answered, so the exam may be submitted without it */
  onPaused?: (questionId: number, on: boolean) => void
  /** the server's start of the sitting being answered */
  sittingStart?: string | null
  /** resolves once the server confirmed that start; a recording sent before it would count for no sitting */
  confirmStart?: () => Promise<boolean>
}

export function SpeakingQuestionV2(props: Props) {
  const on = useFeature('ai_speaking')
  if (!on || !props.question.speaking) return null
  return <SpeakingQuestionInner {...props} />
}

function renewDate(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString(uiLocale(), { day: 'numeric', month: currentLanguage() === 'ar' ? 'long' : 'short' })
}

/** `kept`: the student already has an answer to this question, so only another try is closed (no policy applies). */
function UsedUpBanner({ date, policy, kept }: { date: string | null; policy?: SpeakingPolicy; kept?: boolean }) {
  const { t } = useTranslation()
  return (
    <section role="status" data-speaking-used-up className="flex items-start gap-3 rounded-[20px] bg-ui-warn-bg p-5 text-ui-warn">
      <Clock aria-hidden="true" className="mt-0.5 h-5 w-5 flex-none" />
      <div className="flex flex-col gap-1.5">
        <h2 className="m-0 text-[16px] font-bold">{t('speaking.usedUp.title')}</h2>
        <p className="m-0 text-[13.5px] leading-relaxed">
          {date ? t('speaking.usedUp.body', { date }) : t('speaking.usedUp.bodyNoDate')} {!kept && t('speaking.usedUp.seen')}
        </p>
        {kept && <p data-speaking-kept className="m-0 text-[13.5px] font-bold leading-relaxed">{t('speaking.usedUp.kept')}</p>}
        {policy && !kept && <p data-speaking-policy={policy} className="m-0 text-[13.5px] font-bold leading-relaxed">{t(POLICY_KEY[policy])}</p>}
      </div>
    </section>
  )
}

const POLL_MS = 4000
const SEND_ERROR = { send: 'speaking.sendFailed', encode: 'speaking.encodeFailed', submitted: 'speaking.examSubmitted' } as const

function SpeakingQuestionInner({ question, index, answer, marked, onChange, onMark, onNext, submitted = false, sittingStart, confirmStart, onResult, onPaused }: Props) {
  const { t } = useTranslation()
  const cfg = question.speaking!
  const params = useParams()
  const ref = { courseId: Number(params.courseId), assessmentId: Number(params.assessmentId), questionId: question.id }
  const cap = capSeconds(cfg.max_recording_seconds)
  const rtl = isRtlLanguage(cfg.language)

  const [recId, setRecId] = useState<number | null>(answer?.recordingId ?? cfg.latest_recording_id ?? null)
  const [uploaded, setUploaded] = useState<SpeakingRecording | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [usedUp, setUsedUp] = useState<{ resets_on?: string | null; out_of_minutes_policy?: SpeakingPolicy } | null>(null)
  const [sendError, setSendError] = useState<'send' | 'encode' | 'submitted' | false>(false)
  const [sending, setSending] = useState(false)
  const [full, setFull] = useState(false) // the server said every attempt is used
  // the recording being sent: a retry of the same audio keeps its id and number, new audio gets its own
  const take = useRef<{ blob: Blob; id: string; no: number } | null>(null)
  const [finalFor, setFinalFor] = useState<number | null>(null) // the recording whose answer is final: polling stops

  // asked again when the question opens: minutes may have been added since the last answer
  const { data: usage, isFetching: asking } = useGetSpeakingUsageQuery(undefined, { refetchOnMountOrArgChange: true })
  const [upload] = useUploadSpeakingRecordingMutation()
  const { data: polled } = useGetSpeakingRecordingQuery({ ...ref, id: recId ?? 0 }, { skip: recId === null, pollingInterval: finalFor === recId ? 0 : POLL_MS,
    // handed in: the teacher's guide may come with the result only now
    refetchOnMountOrArgChange: submitted })
  const found = polled?.id === recId ? polled : uploaded?.id === recId ? uploaded : null
  // The page may still hold the last sitting's recording (its refresh failed). The server takes only recordings made since
  // the sitting started, so an older one is not shown and never becomes the answer.
  const outdated = !!found && !submitted && !!sittingStart && Date.parse(found.created_at) < Date.parse(sittingStart)
  const rec = outdated ? null : found
  const polledStatus = polled?.id === recId ? polled.status : undefined
  const settled = rec?.status === 'ready' || rec?.status === 'failed'

  // poll only while the result is pending: a final answer stops it, a new recording (a new id) polls again
  if ((polledStatus === 'ready' || polledStatus === 'failed') && finalFor !== recId) setFinalFor(recId)

  const reported = useRef<number | null>(null)
  useEffect(() => {
    if (!settled || recId === null || reported.current === recId) return
    reported.current = recId
    onResult?.()
  }, [settled, recId, onResult])

  // The card shows a recording the exam has no answer for (its upload answer was lost, or this browser has no saved copy):
  // it is the answer, or the submit would ask for one the student already gave.
  const adopted = useRef<number | null>(null)
  const staleAnswer = outdated && answer?.recordingId === found.id   // taken before the start call answered
  useEffect(() => { if (staleAnswer) onChange({ selectedIds: [], text: '' }) }, [staleAnswer, onChange])
  useEffect(() => {
    if (submitted || !rec || answer?.recordingId === rec.id || adopted.current === rec.id) return
    adopted.current = rec.id
    onChange({ selectedIds: [], text: '', recordingId: rec.id })
  }, [submitted, rec, answer?.recordingId, onChange])

  const recorder = useRecorder(cap)
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [playedAt, setPlayedAt] = useState(0)

  const attemptsLeft = rec?.attempts_left ?? uploaded?.attempts_left ?? Math.max(0, cfg.max_attempts - (cfg.attempts_made ?? 0))
  const attemptNo = Math.min(cfg.max_attempts, cfg.max_attempts - attemptsLeft + 1)
  const lockedByUsage = typeof usage?.remaining_minutes === 'number' && usage.remaining_minutes <= 0
  // the exam was loaded earlier: what the server says now wins over what it said then
  const lockedNow = !asking && typeof usage?.minutes_used_up === 'boolean' ? usage.minutes_used_up : !!cfg.minutes_used_up || lockedByUsage
  const locked = !settled && !rec && (usedUp !== null || lockedNow)
  useEffect(() => { onPaused?.(question.id, locked) }, [onPaused, question.id, locked])
  const date = renewDate(usedUp?.resets_on ?? cfg.resets_on ?? usage?.resets_on)
  const policy = usedUp?.out_of_minutes_policy ?? cfg.out_of_minutes_policy

  const showRecorder = !submitted && !locked && (!rec || retrying)
  // an answer is in, but there are no minutes for another try: say so and do not offer one
  const noRetake = !submitted && !retrying && settled && attemptsLeft > 0 && (usedUp !== null || lockedByUsage)
  const canRetry = !submitted && attemptsLeft > 0 && !noRetake
  const recording = recorder.state === 'recording'
  const recorded = recorder.state === 'recorded'
  const status = locked ? <StatusChip tone="warn">{t('speaking.status.paused')}</StatusChip>
    : recording && showRecorder ? <StatusChip tone="bad">{t('speaking.status.recording')}</StatusChip>
      : rec && !retrying && rec.status === 'pending' ? <StatusChip tone="warn">{t('speaking.status.review')}</StatusChip>
        : rec && !retrying && rec.status === 'ready' ? <StatusChip tone="good">{t(rec.details_hidden ? 'speaking.status.saved' : 'speaking.status.result')}</StatusChip>
          : null

  async function send() {
    if (!recorder.blob || sending) return
    setSending(true)
    setSendError(false)
    try {
      const out = await encodeRecording(recorder.blob)
      if (confirmStart && !(await confirmStart())) return setSendError('send')   // the recording stays, to send again
      if (take.current?.blob !== recorder.blob) take.current = { blob: recorder.blob, id: newTakeId(), no: attemptNo }
      const res = await upload({ ...ref, audio: out.blob, filename: out.filename, attemptNo: take.current.no, takeId: take.current.id }).unwrap()
      take.current = null
      setUploaded(res)
      setRecId(res.id)
      setRetrying(false)
      setPlaying(false)
      setPlayedAt(0)
      recorder.reset()
      onChange({ selectedIds: [], text: '', recordingId: res.id })
    } catch (e) {
      const used = usedUpFrom(e)
      const last = lastTakeWhenFull(e)
      if (used) {
        setUsedUp(used)
        if (rec) { setRetrying(false); setPlaying(false); setPlayedAt(0); recorder.reset() }   // back to the answer that counts
      } else if (last !== undefined) {
        // earlier takes reached the server although their answers did not reach this page: show the last one
        setFull(true)
        if (last !== null) { setRecId(last); setRetrying(false); recorder.reset() }
      }
      else setSendError(e instanceof EncodeError ? 'encode' : isExamSubmitted(e) ? 'submitted' : 'send')
    } finally {
      setSending(false)
    }
  }

  function togglePlay() {
    const el = audio.current
    if (!el) return
    if (el.paused) void el.play().catch(() => setPlaying(false))
    else el.pause()
  }

  const unavailable = recorder.state === 'unsupported' ? t('speaking.noRecorder')
    : recorder.state === 'denied' ? t('speaking.micDenied')
      : recorder.state === 'error' ? t('speaking.micError') : null

  const progress = recording ? recorder.seconds / cap : recorded && recorder.seconds > 0 ? playedAt / recorder.seconds : 0
  const timeLabel = recorded ? `${clock(playedAt)} / ${clock(recorder.seconds)}` : `${clock(recording ? recorder.seconds : 0)} / ${clock(cap)}`
  const noAttempts = attemptsLeft <= 0

  return (
    <>
      {(locked || noRetake) && <UsedUpBanner date={date} policy={policy} kept={noRetake} />}
      <Card data-speaking-card={rec && !retrying ? rec.status : locked ? 'locked' : 'answer'} className="flex flex-col gap-4 p-5 sm:p-[22px]">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-[10px] bg-ui-primary text-sm font-bold text-ui-on-primary">{index + 1}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="m-0 text-[16px] font-bold leading-relaxed text-ui-ink"><span dir="auto">{question.text}</span></p>
            <span className="flex flex-wrap items-center gap-2.5">
              <span className="text-[12.5px] font-semibold text-ui-ink-muted">{t('quiz.marks', { n: Number(question.marks) })}</span>
              <Chip className="gap-1.5 rounded-md"><Sparkles aria-hidden="true" className="h-3 w-3" />{t('speaking.badge')}</Chip>
              {cfg.language && (
                <span data-speaking-language={cfg.language}>
                  <Chip className="gap-1.5 rounded-md">
                    <Languages aria-hidden="true" className="h-3 w-3" />
                    <bdi dir={rtl ? 'rtl' : 'ltr'} lang={cfg.language}>{cfg.language_name || cfg.language}</bdi>
                  </Chip>
                </span>
              )}
              {status}
            </span>
          </div>
          {!submitted && <button type="button" onClick={onMark} aria-pressed={marked} title={marked ? t('quiz.unmark') : t('quiz.mark')} aria-label={marked ? t('quiz.unmark') : t('quiz.mark')}
            className={cn('flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-ui-primary-ink',
              marked ? 'bg-ui-tint-accent text-ui-accent-ink' : 'bg-ui-sunken text-ui-ink-soft hover:text-ui-accent-ink')}>
            {marked ? <BookmarkCheck className="h-5 w-5" /> : <Bookmark className="h-5 w-5" />}
          </button>}
        </div>

        {cfg.guide && !submitted && (!rec || retrying || locked) && (
          <PronunciationGuideV2 text={cfg.reference_text} lang={cfg.language} rtl={rtl} guide={cfg.guide} />
        )}
        {cfg.reference_text && !(cfg.guide && !submitted) && (!rec || retrying || locked) && (
          <div className="py-0.5">
            <span dir={rtl ? 'rtl' : 'ltr'} lang={cfg.language} data-speaking-reference
              className={cn('isolate block text-[24px] leading-[1.7] text-ui-ink', locked && 'opacity-60')}>
              {cfg.reference_text}
            </span>
          </div>
        )}

        {submitted && !rec && recId === null && (
          <p data-speaking-none className="m-0 text-[13.5px] text-ui-ink-muted">{t('speaking.notRecorded')}</p>
        )}

        {locked && !submitted && (
          <>
            <RecorderRow disabled progress={0} label={`0:00 / ${clock(cap)}`} action={<RoundButton kind="mic" disabled label={t('speaking.record')} />} />
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[12.5px] text-ui-ink-muted">{t('speaking.recordingDisabled')}</span>
              {onNext && <ActionButton className="ms-auto" onClick={onNext}>{t('speaking.skipNext')}</ActionButton>}
            </div>
          </>
        )}

        {showRecorder && (
          <RecorderBoundary fallback={<RecorderNotice message={t('speaking.micError')} />}>
            {unavailable ? <RecorderNotice message={unavailable} /> : (
              <>
                <RecorderRow progress={progress} level={recorder.level} label={timeLabel}
                  action={recording ? <RoundButton kind="stop" label={t('speaking.stop')} onClick={recorder.stop} />
                    : recorded ? <RoundButton kind={playing ? 'pause' : 'play'} label={playing ? t('speaking.pause') : t('speaking.listen')} onClick={togglePlay} />
                      : <RoundButton kind="mic" label={t('speaking.record')} onClick={() => void recorder.start()} disabled={noAttempts || sending} />} />
                {recorder.url && (
                  <audio ref={audio} src={recorder.url} preload="auto" className="hidden"
                    onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                    onEnded={() => { setPlaying(false); setPlayedAt(0) }}
                    onTimeUpdate={(e) => setPlayedAt(e.currentTarget.currentTime)} />
                )}
                <HintRow hint={noAttempts ? t('speaking.noAttempts') : t('speaking.hint', { n: attemptNo, max: cfg.max_attempts, s: cap })}>
                  <ActionButton variant="outline" disabled={!recorded || sending}
                    onClick={() => { setPlaying(false); setPlayedAt(0); setSendError(false); recorder.reset() }}>{t('speaking.recordAgain')}</ActionButton>
                  <ActionButton disabled={!recorded || sending || noAttempts} onClick={() => void send()}>
                    {sending ? t('speaking.sending') : t('speaking.send')}
                  </ActionButton>
                </HintRow>
                {sendError && <p role="alert" className="m-0 rounded-xl bg-ui-bad-bg px-4 py-3 text-[13.5px] text-ui-bad">{t(SEND_ERROR[sendError])}</p>}
              </>
            )}
          </RecorderBoundary>
        )}

        {full && !submitted && <p role="status" className="m-0 text-[13.5px] text-ui-ink-muted">{t('speaking.noAttempts')}</p>}

        {rec && !retrying && rec.status === 'pending' && <Pending />}

        {rec && !retrying && rec.status === 'failed' && (
          <>
            <p role="alert" data-speaking-failed className="m-0 rounded-xl bg-ui-bad-bg px-4 py-3.5 text-[14px] leading-relaxed text-ui-bad">{t(submitted ? 'speaking.failedSubmitted' : 'speaking.failed')}</p>
            {canRetry && <div className="flex"><ActionButton variant="outline" className="ms-auto" onClick={() => setRetrying(true)}>{t('speaking.recordAgain')}</ActionButton></div>}
          </>
        )}

        {rec && !retrying && rec.status === 'ready' && rec.details_hidden && (
          <div className="flex flex-wrap items-center gap-3" data-speaking-hidden>
            <p className="m-0 text-[13.5px] leading-relaxed text-ui-ink-soft">{t('speaking.resultLater')}</p>
            {canRetry && <ActionButton variant="outline" className="ms-auto" onClick={() => setRetrying(true)}>{t('speaking.tryAgain', { count: attemptsLeft })}</ActionButton>}
          </div>
        )}

        {rec && !retrying && rec.status === 'ready' && rec.points && (
          <>
          <ResultView recording={rec} caps={cfg.criteria_points} referenceText={cfg.reference_text}>
            {canRetry && (
              <div className="flex">
                <ActionButton variant="outline" className="ms-auto" onClick={() => setRetrying(true)}>{t('speaking.tryAgain', { count: attemptsLeft })}</ActionButton>
              </div>
            )}
          </ResultView>
          {rec.guide && (
            <section aria-label={t('speaking.guide.title')} className="flex flex-col gap-3 border-t border-ui-line pt-4">
              <h3 className="m-0 text-[15px] font-bold text-ui-ink">{t('speaking.guide.title')}</h3>
              <PronunciationGuideV2 text={cfg.reference_text} lang={cfg.language} rtl={rtl} guide={rec.guide} />
            </section>
          )}
          </>
        )}
      </Card>
    </>
  )
}
