/**
 * Stands in place of the Start button of an exam with Speaking questions on the current screens, which cannot draw them (ui_v2 off, or the
 * config request failed: lib/uiVersion.ts). Nothing is started. After a failed config it is asked for again by itself:
 * once it answers, the redesigned exam replaces this message. A student whose exam is already running (`onContinue`) may
 * go on here without the recorder, so the clock never runs out on an exam that cannot be submitted.
 */
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useClientConfigQuery } from '@/services/configApi'

const ASK_AGAIN_MS = 5000   // plus up to as much again at random: after an outage the pages do not all ask at once

export function SpeakingBlocked({ courseId, onContinue }: { courseId: number; onContinue?: () => void }) {
  const { t } = useTranslation()
  const { isError, refetch } = useClientConfigQuery()
  useEffect(() => {
    if (!isError) return
    const timer = setTimeout(() => void refetch(), ASK_AGAIN_MS * (1 + Math.random()))
    return () => clearTimeout(timer)
  }, [isError, refetch])
  return (
    <div role="alert" data-speaking-blocked className="flex w-full flex-col items-center gap-3 rounded-2xl border border-dashed border-border px-4 py-5">
      <p className="max-w-md text-sm text-muted-foreground leading-relaxed">{t('quiz.speakingBlocked')}</p>
      <button type="button" onClick={() => window.location.reload()} className="text-sm font-semibold text-gold hover:underline cursor-pointer">{t('quiz.speakingReload')}</button>
      {onContinue && (
        <>
          <p className="max-w-md text-sm text-muted-foreground leading-relaxed">{t('quiz.speakingRunning')}</p>
          <button type="button" onClick={onContinue} className="text-sm font-semibold text-gold hover:underline cursor-pointer">{t('quiz.speakingContinue')}</button>
        </>
      )}
      <Link to={`/courses/${courseId}`} className="text-sm text-muted-foreground hover:underline cursor-pointer">{t('lecture.backToCourse')}</Link>
    </div>
  )
}
