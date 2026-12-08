/**
 * "خلّصت الدرس" (§24) on the v2 lecture page. One notion of done: the button sets the same completion the watch
 * rule sets (LectureProgress.completed_at), so the home progress and the parent dashboard count it with no
 * second counter. Done shows "تم ✓"; the student may undo their own mark, never a completion by watching
 * (the API answers can_unmark). The answer updates the lecture and the course tree in place (coursesApi).
 *
 * One button, kept at the same place in the tree for both states, so keyboard focus stays on it after a click.
 */
import { useTranslation } from 'react-i18next'
import { Check, CheckCircle2, Undo2 } from 'lucide-react'
import { useSetLectureDoneMutation } from '@/services/coursesApi'
import type { LectureProgressState } from '@/types/api'
import { Card, buttonClass } from '@/components/kit'
import { cn } from '@/lib/utils'

export function MarkDoneV2({ courseId, lectureId, progress }: {
  courseId: number; lectureId: number; progress: LectureProgressState
}) {
  const { t } = useTranslation()
  const [setDone, { isLoading, isError }] = useSetLectureDoneMutation()
  const done = progress.completed
  const canUndo = done && progress.can_unmark === true
  const how = !done ? null : progress.completed_by === 'watch' ? 'lectureV2.doneByWatch'
    : progress.completed_by === 'student' ? 'lectureV2.doneByMark' : null

  return (
    <Card data-mark-done={done ? 'done' : 'todo'}
      className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between md:px-6">
      <div aria-live="polite" className="flex min-w-0 items-center gap-3">
        {done ? (
          <>
            <span aria-hidden="true" className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-ui-good-bg text-ui-good">
              <Check className="h-5 w-5" />
            </span>
            <span className="flex min-w-0 flex-col">
              <b className="text-[15px] text-ui-good">{t('lectureV2.done')}</b>
              {how && <span className="text-[13px] text-ui-ink-muted">{t(how)}</span>}
            </span>
          </>
        ) : (
          <p className="m-0 text-sm text-ui-ink-soft">{t('lectureV2.markDoneHint')}</p>
        )}
      </div>
      <div className="flex flex-col gap-1 sm:items-end">
        {(!done || canUndo) && (
          <button type="button" data-mark-done-button={done ? 'undo' : 'mark'} disabled={isLoading} aria-busy={isLoading || undefined}
            onClick={() => { void setDone({ courseId, lectureId, done: !done }) }}
            className={buttonClass(done ? 'quiet' : 'primary', cn('w-full flex-none sm:w-auto', done && 'border border-ui-line-strong'))}>
            {done
              ? <><Undo2 aria-hidden="true" className="h-4 w-4" />{t('lectureV2.undo')}</>
              : <><CheckCircle2 aria-hidden="true" className="h-4 w-4" />{t('lectureV2.markDone')}</>}
          </button>
        )}
        {isError && <p role="alert" className="m-0 text-[13px] text-ui-bad">{t('lectureV2.saveError')}</p>}
      </div>
    </Card>
  )
}
