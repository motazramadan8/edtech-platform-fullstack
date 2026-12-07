/**
 * The redesigned lecture page (ui_v2, docs/design/redesign.md §3.1, Course mockup). Same calls, same checks and
 * the same protected player as the current page (§4): the video plays only through ProtectedPlayer (directly or
 * inside InteractiveLecturePlayer), with the student watermark inside the player wrapper, raised above the
 * player's controls (§4.1). Chapters and in-video questions stay behind their own features.
 */
import { useParams, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { BookOpen, ChevronLeft, Clock, Layers } from 'lucide-react'
import { useGetLectureQuery, useGetCourseQuery } from '@/services/coursesApi'
import { useMeQuery } from '@/services/authApi'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { ProtectedPlayer } from '@/components/video/ProtectedPlayer'
import { PlaybackRenewal } from '@/components/video/PlaybackRenewal'
import { watermarkText } from '@/lib/watermark'
import { formatClock } from '@/lib/format'
import { useFeature } from '@/lib/features'
import { InteractiveLecturePlayer } from '@/components/interactive/InteractiveLecturePlayer'
import { Card, Chip, EmptyState, ListRow, PageHeader, Skeleton, buttonClass } from '@/components/kit'

export default function LecturePageV2() {
  const { t } = useTranslation()
  const { courseId, lectureId } = useParams<{ courseId: string; lectureId: string }>()
  const cId = Number(courseId)
  const lId = Number(lectureId)

  const { data: course } = useGetCourseQuery(cId)
  const { data: lecture, isLoading, isError } = useGetLectureQuery({ courseId: cId, lectureId: lId })
  const { data: me } = useMeQuery()
  const chaptersOn = useFeature('lecture_chapters')
  const questionsOn = useFeature('interactive_questions')

  const crumbs = [
    { label: t('nav.courses'), to: '/courses' },
    { label: course?.title ?? '…', to: `/courses/${cId}` },
    { label: lecture?.title ?? '…' },
  ]

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-6">
        {lecture ? (
          <PageHeader
            back={`/courses/${cId}`}
            crumbs={crumbs}
            title={lecture.title}
            meta={<>
              <Chip>{t('lecture.label')}</Chip>
              {lecture.duration_seconds ? (
                // the real length (finding #1): exact, as the player shows it
                <span className="inline-flex items-center gap-1.5" data-duration="seconds">
                  <Clock aria-hidden="true" className="h-4 w-4" />
                  <span className="sr-only">{t('lecture.length')}</span>
                  <span dir="ltr" className="tabular-nums">{formatClock(lecture.duration_seconds)}</span>
                </span>
              ) : lecture.duration ? (
                <span className="inline-flex items-center gap-1.5" data-duration="minutes">
                  <Clock aria-hidden="true" className="h-4 w-4" /> {t('lecture.minutes', { count: lecture.duration })}
                </span>
              ) : null}
            </>}
          />
        ) : (
          <PageHeader back={`/courses/${cId}`} crumbs={crumbs} title={isError ? t('lecture.notFound') : '…'} />
        )}

        {isLoading && (
          <div className="flex flex-col gap-4" aria-busy="true">
            <Skeleton className="aspect-video w-full rounded-3xl" />
            <Skeleton className="h-24 w-full" />
          </div>
        )}

        {isError && (
          <EmptyState
            icon={<BookOpen className="h-7 w-7" />}
            title={t('lecture.notFound')}
            action={<Link to={`/courses/${cId}`} className={buttonClass('outline')}>{t('lecture.backToCourse')}</Link>}
          />
        )}

        {lecture && (
          <div className="flex flex-wrap items-start gap-6">
            <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-5">
              <PlaybackRenewal courseId={cId} lectureId={lecture.id}>
                {chaptersOn || questionsOn ? (
                  <InteractiveLecturePlayer
                    key={lecture.id}
                    courseId={cId}
                    lectureId={lecture.id}
                    video={lecture.video}
                    watermark={watermarkText(me)}
                    chaptersOn={chaptersOn}
                    questionsOn={questionsOn}
                    v2
                  />
                ) : (
                  <ProtectedPlayer key={lecture.id} video={lecture.video} watermark={watermarkText(me)} raisedWatermark />
                )}
              </PlaybackRenewal>

              {lecture.description && (
                <Card className="flex flex-col gap-3 p-6">
                  <h2 id="lecture-about" className="m-0 font-ui-display text-[17px] font-bold text-ui-ink">{t('lectureV2.about')}</h2>
                  <p className="m-0 whitespace-pre-line text-[15px] leading-[1.9] text-ui-ink-soft">{lecture.description}</p>
                </Card>
              )}
            </div>

            <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 lg:max-w-[400px]">
              {course && course.modules.length > 0 && (
                <Card className="flex flex-col gap-1 overflow-hidden pb-3">
                  <h2 id="lecture-course-content" className="m-0 border-b border-ui-line px-5 py-4 font-ui-display text-[18px] font-bold text-ui-ink">
                    {t('course.content')}
                  </h2>
                  <ul className="m-0 flex list-none flex-col gap-1 px-2 pt-2">
                    {course.modules.map((m) => (
                      <li key={m.id}>
                        <ListRow
                          icon={<Layers className="h-5 w-5" />}
                          title={m.title}
                          subtitle={t('course.lessons', { count: m.lecture_count })}
                          to={`/courses/${cId}/modules/${m.id}`}
                          className="p-2.5"
                        />
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <Link to={`/courses/${cId}`} className={buttonClass('outline', 'w-full justify-between')}>
                {t('lecture.backToCourseContent')}
                <ChevronLeft aria-hidden="true" className="h-4 w-4 ltr:rotate-180" />
              </Link>
            </aside>
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}
