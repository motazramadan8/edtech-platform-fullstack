import { Link, useParams } from 'react-router-dom'
import { AccessProblem } from '@/components/LockedNotice'
import { accessExpiredOf, lockedByOf } from '@/lib/lockedBy'
import { useTranslation } from 'react-i18next'
import { BookOpen, Check, ClipboardCheck, FileText, Layers, Lock, Play, Video } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Card, Chip, EmptyState, ListRow, PageHeader, ProgressBar, Skeleton, buttonClass } from '@/components/kit'
import { formatClock, mediaUrl } from '@/lib/format'
import { useGetCourseModuleQuery, useGetCourseQuery, useGetCourseTreeQuery } from '@/services/coursesApi'
import type { TreeNode } from '@/types/api'
import { leafPath, leaves, type Leaf } from './lectureOutline'

/**
 * /courses/:courseId/modules/:moduleId in the redesign (ui_v2, §3.1; mockup "Course", content list). The same two
 * calls as the current page (the course for the breadcrumb, the unit), plus the course tree once the unit has
 * opened (the same licence check) for the done marks (§24 completed_lecture_ids).
 *
 * - The rows are the unit's own `items`, in the teacher's order, exactly as the server sends them: a hidden lecture,
 *   file, exam or sub-unit (§18) is never in that answer, and a hidden unit answers 404 (the "not found" state).
 * - 403 (no licence): the locked state with the way to the purchase page, as the current page.
 * - Every link is the current page's.
 */
export function ModuleDetailV2() {
  const { t } = useTranslation()
  const { courseId, moduleId } = useParams<{ courseId: string; moduleId: string }>()
  const cId = Number(courseId)
  const mId = Number(moduleId)

  const { data: course } = useGetCourseQuery(cId)
  const { data: module, isLoading, isError, error } = useGetCourseModuleQuery({ courseId: cId, moduleId: mId })
  const { data: tree } = useGetCourseTreeQuery(cId, { skip: !module })
  // lessons done (watched or marked, §24); null with an older API: no marks rather than made-up ones
  const done = tree?.completed_lecture_ids ? new Set(tree.completed_lecture_ids) : null
  const doneAssessments = new Set(tree?.completed_assessment_ids ?? [])

  const locked = (error as { status?: number } | undefined)?.status === 403
  // an exam lock or an ended access is explained by its own notice, not by "buy the course"
  const refusedByRule = !!lockedByOf(error) || accessExpiredOf(error)
  const items = module?.items ?? []
  const lectures = leaves(items).filter((l) => l.kind === 'lecture')
  const doneCount = done ? lectures.filter((l) => done.has(l.item.id)).length : 0
  const imageSrc = mediaUrl(module?.image)
  const subUnits = items.filter((n) => n.kind === 'module').length
  const exercises = leaves(items).filter((l) => l.kind === 'assessment').length

  return (
    <DashboardLayout>
      <div data-screen="module-v2" className="flex flex-col gap-7">
        <PageHeader
          title={<span dir="auto">{module?.title ?? (locked ? t('module.lockedTitle') : isError ? t('module.notFound') : '…')}</span>}
          back={`/courses/${cId}`}
          crumbs={[
            { label: t('nav.courses'), to: '/courses' },
            ...(course ? [{ label: course.title, to: `/courses/${cId}` }] : []),
            ...(module ? [{ label: module.title }] : []),
          ]}
          meta={module && (
            <>
              {subUnits > 0 && <Chip tone="neutral"><Layers aria-hidden="true" className="h-3.5 w-3.5" />{t('module.subUnits', { count: subUnits })}</Chip>}
              {lectures.length > 0 && <Chip tone="primary"><Video aria-hidden="true" className="h-3.5 w-3.5" />{t('course.videos', { count: lectures.length })}</Chip>}
              {exercises > 0 && <Chip tone="accent"><ClipboardCheck aria-hidden="true" className="h-3.5 w-3.5" />{t('course.exercises', { count: exercises })}</Chip>}
            </>
          )}
        />

        {isLoading && (
          <div className="flex flex-col gap-3" aria-busy="true">
            <Skeleton className="h-32 rounded-3xl" />
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-[76px] rounded-[20px]" />)}
          </div>
        )}

        {isError && <AccessProblem courseId={cId} error={error} v2 />}
        {isError && locked && !refusedByRule && (
          <div data-module-locked>
            <EmptyState icon={<Lock className="h-7 w-7" />} title={t('module.lockedBody')}
              action={<Link to={`/courses/${cId}`} className={buttonClass('primary')}>{t('module.goToPurchase')}</Link>} />
          </div>
        )}

        {isError && !locked && (
          <EmptyState icon={<Layers className="h-7 w-7" />} title={t('module.notFound')}
            action={<Link to={`/courses/${cId}`} className={buttonClass('outline')}>{t('lecture.backToCourse')}</Link>} />
        )}

        {module && (
          <>
            {(imageSrc || module.description || (done && lectures.length > 0)) && (
              <Card className="flex flex-col overflow-hidden sm:flex-row">
                {imageSrc && <img src={imageSrc} alt="" className="h-44 w-full flex-none object-cover sm:h-auto sm:w-60" />}
                <div className="flex min-w-0 flex-1 flex-col justify-center gap-4 p-6">
                  {module.description && (
                    <p className="m-0 whitespace-pre-line text-[15px] leading-loose text-ui-ink-soft" dir="auto">{module.description}</p>
                  )}
                  {done && lectures.length > 0 && (
                    <div data-module-progress className="flex flex-col gap-2">
                      <span className="text-sm font-semibold text-ui-ink">
                        {t('lectureV2.doneOf', { done: doneCount, total: lectures.length })}
                      </span>
                      <ProgressBar value={doneCount} max={lectures.length} label={t('lectureV2.doneOf', { done: doneCount, total: lectures.length })} />
                    </div>
                  )}
                </div>
              </Card>
            )}

            {items.length === 0 ? (
              <EmptyState icon={<BookOpen className="h-7 w-7" />} title={t('module.empty')} />
            ) : (
              <section aria-labelledby="module-content" className="flex flex-col gap-3">
                <h2 id="module-content" className="m-0 font-ui-display text-[20px] font-bold text-ui-ink">{t('module.lessons')}</h2>
                {items.map((n) => (n.kind === 'module'
                  ? <SubUnit key={n.placement_id} node={n} courseId={cId} done={done} doneAssessments={doneAssessments} />
                  : <ItemRow key={n.placement_id} leaf={n as Leaf} courseId={cId} done={done} doneAssessments={doneAssessments} />))}
              </section>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  )
}

/** A sub-unit: its title, its lessons done, then every item under it in course order. */
function SubUnit({ node, courseId, done, doneAssessments }: { node: TreeNode; courseId: number; done: ReadonlySet<number> | null; doneAssessments: ReadonlySet<number> }) {
  const { t } = useTranslation()
  const all = leaves(node.children)
  const lectures = all.filter((l) => l.kind === 'lecture')
  const doneCount = done ? lectures.filter((l) => done.has(l.item.id)).length : 0
  const headingId = `module-sub-${node.placement_id}`
  return (
    <section data-sub-unit aria-labelledby={headingId} className="mt-3 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <h3 id={headingId} className="m-0 font-ui-display text-[17px] font-bold text-ui-ink" dir="auto">{node.item.title}</h3>
        {done && lectures.length > 0 && <Chip tone={doneCount === lectures.length ? 'good' : 'neutral'}>{t('lectureV2.doneOf', { done: doneCount, total: lectures.length })}</Chip>}
      </div>
      {all.length === 0
        ? <p className="m-0 rounded-[20px] bg-ui-card px-4 py-3.5 text-sm text-ui-ink-muted shadow-ui-card">{t('module.empty')}</p>
        : all.map((l) => <ItemRow key={l.placement_id} leaf={l} courseId={courseId} done={done} doneAssessments={doneAssessments} />)}
    </section>
  )
}

/** One lecture, file or exam: the same link as the current page; a lecture carries its done mark. */
function ItemRow({ leaf, courseId, done, doneAssessments }: { leaf: Leaf; courseId: number; done: ReadonlySet<number> | null; doneAssessments: ReadonlySet<number> }) {
  const { t } = useTranslation()
  const item = leaf.item
  const lockedBy = (leaf as TreeNode).locked
  if (lockedBy) {   // an exam lock (backend courses/locks.py): listed, opens the explanation page
    return (
      <div data-item={leaf.kind} data-state="locked">
        <ListRow to={leafPath(courseId, leaf)} tone="neutral" icon={<Lock className="h-5 w-5" />}
          title={<span dir="auto">{item.title}</span>}
          subtitle={t('locked.body', { title: lockedBy.title })} />
      </div>
    )
  }
  if (leaf.kind === 'lecture') {
    const isDone = done?.has(item.id) ?? false
    const length = item.duration_seconds
      ? <span dir="ltr">{formatClock(item.duration_seconds)}</span>
      : item.duration ? t('lectureV2.minutes', { count: item.duration }) : null
    return (
      <div data-item="lecture" data-state={isDone ? 'done' : 'todo'}>
        <ListRow to={leafPath(courseId, leaf)} done={isDone}
          icon={isDone ? <Check className="h-5 w-5" /> : <Play className="h-5 w-5" />}
          title={<span dir="auto">{item.title}</span>}
          subtitle={<>
            {isDone && <span className="sr-only">{t('lectureV2.done')} </span>}
            {length ?? t('lectureV2.kind_lecture')}
          </>} />
      </div>
    )
  }
  if (leaf.kind === 'document') {
    return (
      <div data-item="document">
        <ListRow to={leafPath(courseId, leaf)} tone="neutral" icon={<FileText className="h-5 w-5" />}
          title={<span dir="auto">{item.title}</span>}
          subtitle={item.file ? t('lectureV2.kind_document') : t('module.unavailable')} />
      </div>
    )
  }
  const parts = [
    item.assessment_type ? t(`assessment.type.${item.assessment_type}`, { defaultValue: item.assessment_type }) : t('lectureV2.kind_assessment'),
    item.time_limit ? t('lectureV2.minutes', { count: item.time_limit }) : null,
    item.question_count !== undefined ? t('lectureV2.questions', { count: item.question_count }) : null,
  ].filter(Boolean)
  const isDone = doneAssessments.has(item.id)
  return (
    <div data-item="assessment" data-state={isDone ? 'done' : 'todo'}>
      <ListRow to={leafPath(courseId, leaf)} tone="accent" done={isDone}
        icon={isDone ? <Check className="h-5 w-5" /> : <ClipboardCheck className="h-5 w-5" />}
        title={<span dir="auto">{item.title}</span>}
        subtitle={<>{isDone && <span className="sr-only">{t('lectureV2.done')} </span>}{parts.join(' · ')}</>} />
    </div>
  )
}
