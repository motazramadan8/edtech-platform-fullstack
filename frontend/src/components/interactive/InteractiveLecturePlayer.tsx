import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListVideo, Lock } from 'lucide-react'
import { ProtectedPlayer, type PlayerControl, type PlayerMarker } from '@/components/video/ProtectedPlayer'
import {
  useAnswerCheckpointMutation, useGetLectureChaptersQuery, useGetLectureCheckpointsQuery,
} from '@/services/interactiveApi'
import { chapterIndexAt, clampSeek, completeGate, driftTarget, dueGate, type Gate } from '@/lib/interactive/machine'
import type { LectureVideo } from '@/types/api'
import { CheckpointOverlay, type SubmitResult } from './CheckpointOverlay'

function fmt(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * The lecture player with chapters and/or in-video questions (each behind its own signed feature). Used only
 * when at least one of the two features is on; otherwise the page renders the plain ProtectedPlayer exactly as
 * before.
 *
 * `v2` (the ui_v2 lecture page only): the watermark's raised layering (docs/design/redesign.md §4.1) and the
 * chapters drawn as chips. The seek guard, the question overlay and every call are the same either way.
 */
export function InteractiveLecturePlayer({ courseId, lectureId, video, watermark, chaptersOn, questionsOn, v2 = false }: {
  courseId: number
  lectureId: number
  video: LectureVideo
  watermark: string
  chaptersOn: boolean
  questionsOn: boolean
  v2?: boolean
}) {
  const { t } = useTranslation()
  const args = { courseId, lectureId }
  const { data: chapters = [] } = useGetLectureChaptersQuery(args, { skip: !chaptersOn })
  const { data: checkpoints, isLoading: cpLoading, refetch: refetchCheckpoints } = useGetLectureCheckpointsQuery(args, { skip: !questionsOn })
  const [answer] = useAnswerCheckpointMutation()

  // completed on the server (earlier viewings) + completed in this viewing
  const [doneHere, setDoneHere] = useState<ReadonlySet<number>>(() => new Set())
  const gates = useMemo<Gate[]>(() => {
    const fromServer = (checkpoints ?? []).map((c) => ({ id: c.id, at: c.at_seconds, completed: c.completed }))
    return [...doneHere].reduce((g, id) => completeGate(g, id), fromServer)
  }, [checkpoints, doneHere])
  const [asking, setAsking] = useState<number | null>(null)
  const [current, setCurrent] = useState(0)
  const controlRef = useRef<PlayerControl | null>(null)
  const onControl = useCallback((c: PlayerControl) => { controlRef.current = c }, [])

  // While the questions are loading, no forward seek at all (the drift guard also catches up once they arrive).
  const waiting = questionsOn && cpLoading
  const guard = useCallback((from: number, to: number) => (waiting ? Math.min(from, to) : clampSeek(gates, from, to)), [gates, waiting])

  const onTime = useCallback((now: number, control: PlayerControl) => {
    setCurrent(now)
    if (asking !== null) return
    const back = driftTarget(gates, now)
    if (back !== null) { control.seek(back); return }
    const gate = dueGate(gates, now)
    if (gate) { control.pause(); setAsking(gate.id) }
  }, [gates, asking])

  const markers = useMemo<PlayerMarker[]>(() => [
    ...chapters.map((c) => ({ at: c.start_seconds, kind: 'chapter' as const, label: c.title })),
    ...gates.map((g) => ({ at: g.at, kind: 'question' as const, done: g.completed })),
  ], [chapters, gates])

  const checkpoint = asking !== null ? checkpoints?.find((c) => c.id === asking) : undefined

  async function submit(body: { selected_choice_ids: number[]; text_answer: string }): Promise<SubmitResult> {
    const r = await answer({ ...args, checkpointId: asking!, ...body })
    if ('data' in r && r.data) return { ok: true, verdict: r.data }
    const status = 'error' in r && r.error && 'status' in r.error && typeof r.error.status === 'number' ? r.error.status : 0
    return { ok: false, status }
  }

  /** The question is completed, or (unavailable: 403 / 404) this viewer cannot answer it: release it for this
   *  viewing either way, and reload the list in the second case (a removed question then disappears). */
  function done(how?: { unavailable: true }) {
    if (asking === null) return
    setDoneHere((d) => new Set(d).add(asking))
    setAsking(null)
    controlRef.current?.play()
    if (how?.unavailable) refetchCheckpoints()
  }

  /** The list is read again for a photo whose link ended; the open question and what is chosen in it stay. */
  async function renewPhoto() {
    const fresh = await refetchCheckpoints().unwrap()
    const asked = fresh.find((c) => c.id === asking)
    if (!asked) done({ unavailable: true }) // removed meanwhile: never held behind it
    return asked?.question.image
  }

  function jump(start: number) {
    const target = clampSeek(gates, current, start)
    controlRef.current?.seek(target)
  }

  const activeChapter = chapterIndexAt(chapters, current)
  const openAt = gates.filter((g) => !g.completed).reduce((m, g) => Math.min(m, g.at), Infinity)

  return (
    <div className="space-y-4">
      <ProtectedPlayer
        video={video}
        watermark={watermark}
        raisedWatermark={v2}
        interactive={{
          markers,
          guard,
          onTime,
          onControl,
          overlay: checkpoint ? <CheckpointOverlay key={checkpoint.id} checkpoint={checkpoint} onSubmit={submit} onDone={done} renewPhoto={renewPhoto} /> : null,
        }}
      />

      {v2 && chaptersOn && chapters.length > 0 && (
        <section aria-labelledby="lecture-chapters">
          <h2 id="lecture-chapters" className="sr-only">{t('interactive.chapters')}</h2>
          <ol className="flex flex-wrap gap-2.5">
            {chapters.map((c, i) => {
              const locked = c.start_seconds > openAt
              const active = i === activeChapter
              return (
                <li key={c.id} className="flex min-w-0 flex-[1_1_160px]">
                  <button
                    type="button"
                    onClick={() => jump(c.start_seconds)}
                    aria-current={active ? 'true' : undefined}
                    title={locked ? t('interactive.lockedChapter') : undefined}
                    className={`flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-2xl px-4 py-3 text-start transition-colors focus-visible:outline-2 focus-visible:outline-ui-primary-ink ${
                      active ? 'bg-ui-tint-primary outline-[1.5px] outline -outline-offset-[1.5px] outline-ui-primary' : 'border border-ui-line-strong bg-ui-card hover:border-ui-primary-ink'
                    }`}
                  >
                    <span className={`flex items-center gap-1.5 text-xs tabular-nums ${active ? 'text-ui-primary-ink' : 'text-ui-ink-muted'}`}>
                      <span dir="ltr">{fmt(c.start_seconds)}</span>
                      {locked && <Lock className="h-3.5 w-3.5 flex-shrink-0" aria-label={t('interactive.lockedChapter')} />}
                    </span>
                    <span className="truncate text-[14.5px] font-semibold text-ui-ink">{c.title}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        </section>
      )}

      {!v2 && chaptersOn && chapters.length > 0 && (
        <section className="rounded-2xl border border-border bg-card p-4" aria-labelledby="lecture-chapters">
          <h2 id="lecture-chapters" className="mb-3 flex items-center gap-2 text-sm font-bold text-foreground">
            <ListVideo className="h-4 w-4 text-astral" /> {t('interactive.chapters')}
          </h2>
          <ol className="space-y-1">
            {chapters.map((c, i) => {
              const locked = c.start_seconds > openAt
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => jump(c.start_seconds)}
                    aria-current={i === activeChapter ? 'true' : undefined}
                    title={locked ? t('interactive.lockedChapter') : undefined}
                    className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-start text-sm transition-colors ${
                      i === activeChapter ? 'bg-gold/10 font-semibold text-foreground' : 'text-muted-foreground hover:bg-accent'
                    }`}
                  >
                    <span className="w-12 flex-shrink-0 tabular-nums text-xs" dir="ltr">{fmt(c.start_seconds)}</span>
                    <span className="flex-1 truncate">{c.title}</span>
                    {locked && <Lock className="h-3.5 w-3.5 flex-shrink-0 opacity-60" aria-label={t('interactive.lockedChapter')} />}
                  </button>
                </li>
              )
            })}
          </ol>
        </section>
      )}
    </div>
  )
}
