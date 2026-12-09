import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { BookOpen, ClipboardList, Layers, Lock, Video } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Card, Chip, EmptyState, ListRow, PageHeader, Skeleton, buttonClass } from '@/components/kit'
import { localName, mediaUrl } from '@/lib/format'
import { useGetCourseModulesQuery, useGetCourseQuery, useGetCourseTreeQuery } from '@/services/coursesApi'
import type { CourseModule, CourseModuleSummary, TreeNode } from '@/types/api'
import { PurchasePanelV2 } from './PurchasePanelV2'
import { CourseStatusChip } from './shared'

function totalLectureCount(mod: CourseModule): number {
  return mod.lecture_count + mod.children.reduce((acc, c) => acc + totalLectureCount(c), 0)
}

function totalAssessmentCount(mod: CourseModule): number {
  return mod.assessment_count + mod.children.reduce((acc, c) => acc + totalAssessmentCount(c), 0)
}

/**
 * /courses/:courseId in the redesign (ui_v2, §3.1; mockups "Course" content list + "Main" card). The same three
 * calls as the current page with the same skip rules: the course, then (with access only) its modules and its
 * tree. Locked: the units preview and the purchase panel. Unlocked: the units as a content list, then the items
 * placed at the course root. Every link is the current page's.
 */
export function CourseDetailV2() {
  const { t } = useTranslation()
  const { courseId } = useParams<{ courseId: string }>()
  const id = Number(courseId)

  const { data: course, isLoading: courseLoading, isError: courseError } = useGetCourseQuery(id)
  const hasAccess = course?.has_access ?? false
  const { data: modules, isLoading: modulesLoading } = useGetCourseModulesQuery(id, { skip: !course || !hasAccess })
  const { data: courseTree } = useGetCourseTreeQuery(id, { skip: !course || !hasAccess })
  const rootItems = (courseTree?.items ?? []).filter((n) => n.kind !== 'module')

  const thumbnailSrc = mediaUrl(course?.thumbnail)
  const locked = course ? !course.has_access && !course.is_free : false

  return (
    <DashboardLayout>
      <div data-screen="course-v2" className="flex flex-col gap-7">
        {courseLoading && (
          <div className="flex flex-col gap-5" aria-busy="true">
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="h-52 rounded-3xl" />
            <Skeleton className="h-64 rounded-3xl" />
          </div>
        )}

        {courseError && (
          <EmptyState icon={<BookOpen className="h-7 w-7" />} title={t('course.notFound')}
            action={<Link to="/courses" className={buttonClass('outline')}>{t('course.backToCourses')}</Link>} />
        )}

        {course && (
          <>
            <PageHeader
              title={<span dir="auto">{course.title}</span>}
              back="/courses"
              crumbs={[{ label: t('nav.courses'), to: '/courses' }, { label: course.title }]}
              meta={
                <>
                  <CourseStatusChip course={course} />
                  <Chip tone="neutral"><Layers aria-hidden="true" className="h-3.5 w-3.5" />{t('course.units', { count: course.module_count })}</Chip>
                  {course.english_level_name && <Chip tone="accent">{course.english_level_name}</Chip>}
                  {course.is_for_all_systems
                    ? <Chip tone="primary">{t('course.forAll')}</Chip>
                    : course.education_systems.map((es) => <Chip key={es.id} tone="neutral">{localName(es)}</Chip>)}
                </>
              }
            />

            {(thumbnailSrc || course.description) && (
              <Card className="flex flex-col overflow-hidden sm:flex-row">
                {thumbnailSrc && (
                  <img src={thumbnailSrc} alt="" className="h-48 w-full flex-none object-cover sm:h-auto sm:w-64" />
                )}
                {course.description && (
                  <p className="m-0 whitespace-pre-line p-6 text-[15px] leading-loose text-ui-ink-soft" dir="auto">{course.description}</p>
                )}
              </Card>
            )}

            {locked ? (
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
                <section aria-labelledby="course-content" className="order-2 flex min-w-0 flex-col gap-3 lg:order-1">
                  <SectionTitle id="course-content" title={t('course.content')}
                    badge={<Chip tone="neutral"><Lock aria-hidden="true" className="h-3.5 w-3.5" />{t('course.locked')}</Chip>} />
                  {course.modules.length === 0
                    ? <EmptyState icon={<Layers className="h-7 w-7" />} title={t('course.noUnits')} />
                    : course.modules.map((mod, i) => <LockedUnitRow key={mod.id} module={mod} index={i} />)}
                </section>
                <div className="order-1 lg:order-2">
                  <div className="lg:sticky lg:top-6"><PurchasePanelV2 course={course} /></div>
                </div>
              </div>
            ) : (
              <section aria-labelledby="course-units" className="flex flex-col gap-3">
                <SectionTitle id="course-units" title={t('course.unitsTitle')}
                  badge={modules && modules.length > 0 ? <Chip tone="neutral">{t('course.mainUnits', { count: modules.length })}</Chip> : undefined} />
                {modulesLoading && [0, 1, 2].map((i) => <Skeleton key={i} className="h-[76px] rounded-[20px]" />)}
                {modules && modules.length === 0 && <EmptyState icon={<Layers className="h-7 w-7" />} title={t('course.noUnits')} />}
                {modules?.map((mod, i) => <UnitRow key={mod.id} module={mod} index={i} courseId={id} />)}
                {rootItems.length > 0 && (
                  <div className="mt-3 flex flex-col gap-2">
                    {rootItems.map((node) => <RootItemRow key={node.placement_id} node={node} courseId={id} />)}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  )
}

function SectionTitle({ id, title, badge }: { id: string; title: string; badge?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <h2 id={id} className="m-0 font-ui-display text-[20px] font-bold text-ui-ink">{title}</h2>
      {badge}
    </div>
  )
}

/** Unit number, or the unit's own image when it has one. */
function UnitBadge({ index, image }: { index: number; image: string | null }) {
  const src = mediaUrl(image)
  if (src) return <img src={src} alt="" className="h-full w-full rounded-2xl object-cover" />
  return <span className="font-ui-display text-base font-bold tabular-nums">{String(index + 1).padStart(2, '0')}</span>
}

/** A unit's subtitle: its videos, exercises and sub-units, counted with the module page's words (module.subUnits). */
function counts(t: TFunction, videos: number, exercises: number, subUnits = 0): string {
  return [
    videos > 0 && t('course.videos', { count: videos }),
    exercises > 0 && t('course.exercises', { count: exercises }),
    subUnits > 0 && t('module.subUnits', { count: subUnits }),
  ].filter(Boolean).join(' · ')
}

function UnitRow({ module, index, courseId }: { module: CourseModule; index: number; courseId: number }) {
  const { t } = useTranslation()
  const subtitle = counts(t, totalLectureCount(module), totalAssessmentCount(module), module.children.length)
  return (
    <ListRow
      to={`/courses/${courseId}/modules/${module.id}`}
      icon={<UnitBadge index={index} image={module.image} />}
      title={<span dir="auto">{module.title}</span>}
      subtitle={subtitle || t('course.unitN', { n: index + 1 })}
    />
  )
}

function LockedUnitRow({ module, index }: { module: CourseModuleSummary; index: number }) {
  const { t } = useTranslation()
  const subtitle = counts(t, module.lecture_count, module.assessment_count)
  return (
    <ListRow
      tone="neutral"
      icon={<UnitBadge index={index} image={null} />}
      title={<span dir="auto">{module.title}</span>}
      subtitle={subtitle || t('course.unitN', { n: index + 1 })}
      trailing={<Lock aria-label={t('course.locked')} className="h-[18px] w-[18px] flex-none text-ui-ink-muted" />}
    />
  )
}

const ROOT_ITEM_META: Record<string, { path: string; Icon: typeof Video; tone: 'primary' | 'accent' | 'neutral' }> = {
  lecture: { path: 'lectures', Icon: Video, tone: 'primary' },
  document: { path: 'documents', Icon: BookOpen, tone: 'neutral' },
  assessment: { path: 'assessments', Icon: ClipboardList, tone: 'accent' },
}

function RootItemRow({ node, courseId }: { node: TreeNode; courseId: number }) {
  const { t } = useTranslation()
  const meta = ROOT_ITEM_META[node.kind]
  if (!meta) return null
  const { Icon } = meta
  return (
    <ListRow
      to={`/courses/${courseId}/${meta.path}/${node.item.id}`}
      tone={meta.tone}
      icon={<Icon className="h-5 w-5" />}
      title={<span dir="auto">{node.item.title}</span>}
      subtitle={t(`course.kind.${node.kind}`)}
    />
  )
}
