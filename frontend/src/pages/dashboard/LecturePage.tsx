import { useParams, Link } from 'react-router-dom'
import { AccessProblem } from '@/components/LockedNotice'
import { accessExpiredOf, lockedByOf } from '@/lib/lockedBy'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Clock, Video, BookOpen } from 'lucide-react'
import { useGetLectureQuery, useGetCourseQuery } from '@/services/coursesApi'
import { useMeQuery } from '@/services/authApi'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { ProtectedPlayer } from '@/components/video/ProtectedPlayer'
import { PlaybackRenewal } from '@/components/video/PlaybackRenewal'
import { useEarlyTicket } from '@/components/video/earlyTicket'
import { watermarkText } from '@/lib/watermark'
import { useFeature } from '@/lib/features'
import { InteractiveLecturePlayer } from '@/components/interactive/InteractiveLecturePlayer'
import { useUiVersion } from '@/lib/uiVersion'
import LecturePageV2 from './v2/LecturePageV2'

/** The redesigned lecture (ui_v2) or the current one; the version is held while a lecture is open. */
export default function LecturePage() {
  return useUiVersion() === 'v2' ? <LecturePageV2 /> : <LecturePageV1 />
}

function LecturePageV1() {
  const { t } = useTranslation()
  const { courseId, lectureId } = useParams<{ courseId: string; lectureId: string }>()
  const cId = Number(courseId)
  const lId = Number(lectureId)

  const { data: course } = useGetCourseQuery(cId)
  const { data: lecture, isLoading, isError, error } = useGetLectureQuery({ courseId: cId, lectureId: lId })
  const earlyTicket = useEarlyTicket(cId, lId)
  const lockedBy = lockedByOf(error)
  const { data: me } = useMeQuery()
  const chaptersOn = useFeature('lecture_chapters')
  const questionsOn = useFeature('interactive_questions')

  return (
    <DashboardLayout>
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-5 flex-wrap">
        <Link to="/courses" className="hover:text-gold transition-colors duration-150 flex items-center gap-1 cursor-pointer">
          <ArrowRight className="w-4 h-4 ltr:rotate-180" />
          {t('nav.courses')}
        </Link>
        <span className="opacity-40">/</span>
        <Link to={`/courses/${cId}`} className="hover:text-gold transition-colors duration-150 cursor-pointer truncate max-w-40">
          {course?.title ?? '...'}
        </Link>
        <span className="opacity-40">/</span>
        <span className="text-foreground font-medium truncate max-w-52">{lecture?.title ?? '...'}</span>
      </nav>

      {isLoading && (
        <div className="space-y-4 animate-pulse">
          <div className="w-full aspect-video rounded-2xl bg-accent" />
          <div className="h-8 w-2/3 bg-accent rounded-xl" />
          <div className="h-4 w-full bg-accent rounded-lg" />
        </div>
      )}

      {isError && <AccessProblem courseId={cId} error={error} />}
      {isError && !lockedBy && !accessExpiredOf(error) && (
        <div className="flex flex-col items-center justify-center py-24 border border-dashed border-border rounded-2xl text-muted-foreground">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">{t('lecture.notFound')}</p>
          <Link to={`/courses/${cId}`} className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            {t('lecture.backToCourse')}
          </Link>
        </div>
      )}

      {lecture && (
        <div className="space-y-6">
          <PlaybackRenewal courseId={cId} lectureId={lecture.id} early={earlyTicket}>
            {chaptersOn || questionsOn ? (
              <InteractiveLecturePlayer
                key={lecture.id}
                courseId={cId}
                lectureId={lecture.id}
                video={lecture.video}
                watermark={watermarkText(me)}
                chaptersOn={chaptersOn}
                questionsOn={questionsOn}
              />
            ) : (
              <ProtectedPlayer key={lecture.id} video={lecture.video} watermark={watermarkText(me)} />
            )}
          </PlaybackRenewal>

          {/* Info card */}
          <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-7 h-7 rounded-lg bg-astral/10 flex items-center justify-center flex-shrink-0">
                    <Video className="w-3.5 h-3.5 text-astral" />
                  </div>
                  <span className="text-xs font-semibold text-astral uppercase tracking-wider">{t('lecture.label')}</span>
                </div>
                <h1 className="text-xl font-bold text-foreground leading-snug">{lecture.title}</h1>
              </div>

              <div className="flex items-center gap-3 flex-shrink-0">
                {lecture.duration && (
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground bg-accent px-3 py-1.5 rounded-full">
                    <Clock className="w-4 h-4" /> {t('lecture.minutes', { count: lecture.duration })}
                  </span>
                )}
              </div>
            </div>

            {lecture.description && (
              <p className="text-sm text-muted-foreground leading-relaxed border-t border-border pt-4">
                {lecture.description}
              </p>
            )}
          </div>

          {/* Back button */}
          <div className="pt-2">
            <Link
              to={`/courses/${cId}`}
              className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-gold transition-colors duration-150 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4 ltr:rotate-180" />
              {t('lecture.backToCourseContent')}
            </Link>
          </div>
        </div>
      )}
    </DashboardLayout>
  )
}
