import { useParams, Link } from 'react-router-dom'
import {
  BookOpen, Video, ClipboardList,
  Layers, ArrowRight, Play, Lock, CheckCircle2,
} from 'lucide-react'
import { useGetCourseQuery, useGetCourseModulesQuery, useGetCourseTreeQuery } from '@/services/coursesApi'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { localName } from '@/lib/format'
import { PurchasePanel } from '@/components/dashboard/PurchasePanel'
import { mediaUrl, formatPrice } from '@/lib/format'
import type { CourseModule, CourseModuleSummary, TreeNode } from '@/types/api'
import { useTranslation } from 'react-i18next'
import { useUiVersion } from '@/lib/uiVersion'
import { CourseDetailV2 } from './v2/CourseDetailV2'

const CARD_GRADIENTS = [
  'from-atlantic to-chosen-blue',
  'from-chosen-blue to-astral',
  'from-astral to-atlantic',
  'from-cover-1 to-chosen-blue',
  'from-atlantic to-cover-2',
  'from-cover-3 to-astral',
]

function totalLectureCount(mod: CourseModule): number {
  return mod.lecture_count + mod.children.reduce((acc, c) => acc + totalLectureCount(c), 0)
}

function totalAssessmentCount(mod: CourseModule): number {
  return mod.assessment_count + mod.children.reduce((acc, c) => acc + totalAssessmentCount(c), 0)
}

// ── Module Card (unlocked, clickable) ────────────────────────────────────────

function ModuleCard({ module, index, courseId }: {
  module: CourseModule
  index: number
  courseId: number
}) {
  const gradient = CARD_GRADIENTS[index % CARD_GRADIENTS.length]
  const lectures = totalLectureCount(module)
  const assessments = totalAssessmentCount(module)
  const { t } = useTranslation()

  return (
    <Link
      to={`/courses/${courseId}/modules/${module.id}`}
      className="group w-full text-start rounded-2xl overflow-hidden border border-border transition-all duration-200 shadow-sm hover:shadow-md hover:border-gold/50 block"
    >
      <div className={`relative bg-gradient-to-br ${gradient} h-32 flex items-end`}>
        {module.image && (
          <img
            src={mediaUrl(module.image)!}
            alt={module.title}
            className="absolute inset-0 w-full h-full object-cover"
          />
        )}
        {!module.image && (
          <span className="absolute top-2 end-3 text-6xl font-black text-white/10 leading-none select-none">
            {index + 1}
          </span>
        )}
        <div className="absolute top-3 start-3 flex gap-1.5">
          {lectures > 0 && (
            <span className="flex items-center gap-0.5 text-[11px] text-white/80 bg-black/30 backdrop-blur-sm px-2 py-0.5 rounded-full">
              <Video className="w-3 h-3" /> {lectures}
            </span>
          )}
          {assessments > 0 && (
            <span className="flex items-center gap-0.5 text-[11px] text-white/80 bg-black/30 backdrop-blur-sm px-2 py-0.5 rounded-full">
              <ClipboardList className="w-3 h-3" /> {assessments}
            </span>
          )}
        </div>
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent p-3 pb-2">
          <p className="text-[11px] font-bold text-white/70 uppercase tracking-wider">
            {t('course.unitN', { n: index + 1 })}
          </p>
        </div>
      </div>

      <div className="bg-card p-3 text-start">
        <h3 className="font-bold text-sm leading-snug line-clamp-2 mb-1 text-foreground group-hover:text-gold transition-colors duration-150">
          {module.title}
        </h3>
        {module.description && (
          <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
            {module.description}
          </p>
        )}
        {(lectures > 0 || assessments > 0 || module.children.length > 0) && (
          <div className="flex items-center gap-3 mt-2 text-[11px] text-muted-foreground">
            {lectures > 0 && (
              <span className="flex items-center gap-1">
                <Play className="w-3 h-3 text-astral" />
                {t('course.videos', { count: lectures })}
              </span>
            )}
            {assessments > 0 && (
              <span className="flex items-center gap-1">
                <ClipboardList className="w-3 h-3 text-atlantic" />
                {t('course.exercises', { count: assessments })}
              </span>
            )}
            {module.children.length > 0 && (
              <span className="flex items-center gap-1">
                <Layers className="w-3 h-3 text-gold" />
                {t('course.lessons', { count: module.children.length })}
              </span>
            )}
          </div>
        )}
      </div>
    </Link>
  )
}

// ── Locked module preview (non-clickable) ────────────────────────────────────

function LockedModuleCard({ module, index }: { module: CourseModuleSummary; index: number }) {
  const { t } = useTranslation()
  const gradient = CARD_GRADIENTS[index % CARD_GRADIENTS.length]

  return (
    <div className="relative w-full text-start rounded-2xl overflow-hidden border border-border shadow-sm select-none">
      <div className={`relative bg-gradient-to-br ${gradient} h-32 flex items-end`}>
        {module.image ? (
          <img
            src={mediaUrl(module.image)!}
            alt={module.title}
            className="absolute inset-0 w-full h-full object-cover opacity-40"
          />
        ) : (
          <span className="absolute top-2 end-3 text-6xl font-black text-white/10 leading-none">
            {index + 1}
          </span>
        )}
        {/* Lock overlay */}
        <div className="absolute inset-0 bg-chosen-blue/50 backdrop-blur-[2px] flex items-center justify-center">
          <div className="w-10 h-10 rounded-full bg-black/40 flex items-center justify-center">
            <Lock className="w-5 h-5 text-gold" />
          </div>
        </div>
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent p-3 pb-2 z-10">
          <p className="text-[11px] font-bold text-white/70 uppercase tracking-wider">
            {t('course.unitN', { n: index + 1 })}
          </p>
        </div>
      </div>

      <div className="bg-card p-3 text-start">
        <h3 className="font-bold text-sm leading-snug line-clamp-2 mb-1 text-foreground">
          {module.title}
        </h3>
        <div className="flex items-center gap-3 mt-2 text-[11px] text-muted-foreground">
          {module.lecture_count > 0 && (
            <span className="flex items-center gap-1">
              <Play className="w-3 h-3 text-astral" />
              {t('course.videos', { count: module.lecture_count })}
            </span>
          )}
          {module.assessment_count > 0 && (
            <span className="flex items-center gap-1">
              <ClipboardList className="w-3 h-3 text-atlantic" />
              {t('course.exercises', { count: module.assessment_count })}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Page ────────────────────────────────────────────────────────────────────

function CourseDetailV1() {
  const { t } = useTranslation()
  const { courseId } = useParams<{ courseId: string }>()
  const id = Number(courseId)

  const { data: course, isLoading: courseLoading, isError: courseError } = useGetCourseQuery(id)

  const hasAccess = course?.has_access ?? false
  // Only fetch the full (gated) module tree once we know the user has access.
  const { data: modules, isLoading: modulesLoading } = useGetCourseModulesQuery(id, {
    skip: !course || !hasAccess,
  })

  // Items placed directly at the course root (not inside a module) — new content-tree capability.
  const { data: courseTree } = useGetCourseTreeQuery(id, { skip: !course || !hasAccess })
  const rootItems = (courseTree?.items ?? []).filter((n) => n.kind !== 'module')

  const thumbnailSrc = mediaUrl(course?.thumbnail)
  const locked = course ? !course.has_access && !course.is_free : false

  return (
    <DashboardLayout>
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-5">
        <Link
          to="/courses"
          className="hover:text-gold transition-colors duration-150 cursor-pointer flex items-center gap-1"
        >
          <ArrowRight className="w-4 h-4 ltr:rotate-180" />
          {t('nav.courses')}
        </Link>
        {course && (
          <>
            <span className="opacity-40">/</span>
            <span className="text-foreground font-medium truncate max-w-48">{course.title}</span>
          </>
        )}
      </nav>

      {courseLoading && (
        <div className="space-y-4 animate-pulse">
          <div className="h-52 bg-accent rounded-2xl" />
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 mt-6">
            {[1, 2, 3, 4].map(i => <div key={i} className="h-44 bg-accent rounded-2xl" />)}
          </div>
        </div>
      )}

      {courseError && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">{t('course.notFound')}</p>
          <Link to="/courses" className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            {t('course.backToCourses')}
          </Link>
        </div>
      )}

      {course && (
        <>
          {/* ── Hero card ─────────────────────────────────────────────── */}
          <div className="rounded-2xl overflow-hidden border border-border shadow-sm mb-8">
            <div className="flex flex-col sm:flex-row">
              <div className="sm:w-64 flex-shrink-0 relative">
                {thumbnailSrc ? (
                  <img
                    src={thumbnailSrc}
                    alt={course.title}
                    className="w-full h-52 sm:h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-52 sm:h-full min-h-[200px] bg-gradient-to-br from-atlantic to-chosen-blue flex items-center justify-center">
                    <BookOpen className="w-16 h-16 text-white/20" />
                  </div>
                )}
              </div>

              <div className="flex-1 bg-gradient-to-br from-atlantic to-chosen-blue p-6 flex flex-col justify-between gap-4">
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold text-concrete-white leading-snug mb-2">
                    {course.title}
                  </h1>
                  {course.description && (
                    <p className="text-sm text-concrete-white/70 leading-relaxed line-clamp-3">
                      {course.description}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Price / ownership pill */}
                  {course.is_enrolled ? (
                    <span className="flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-emerald-500 text-white">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {t('course.active')}
                    </span>
                  ) : course.is_free ? (
                    <span className="text-xs font-bold px-3 py-1 rounded-full bg-astral text-white">
                      {t('course.free')}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-gold text-chosen-blue">
                      <Lock className="w-3.5 h-3.5" />
                      {formatPrice(course.price)}
                    </span>
                  )}

                  <span className="flex items-center gap-1.5 text-xs text-concrete-white/80 bg-white/10 px-3 py-1 rounded-full">
                    <Layers className="w-3.5 h-3.5 text-gold" />
                    {t('course.units', { count: course.module_count })}
                  </span>

                  {course.english_level_name && (
                    <span className="text-xs font-bold px-3 py-1 rounded-full bg-gold text-chosen-blue">
                      {course.english_level_name}
                    </span>
                  )}

                  {course.is_for_all_systems ? (
                    <span className="text-xs font-semibold px-3 py-1 rounded-full bg-astral/30 text-concrete-white border border-astral/40">
                      {t('course.forAll')}
                    </span>
                  ) : (
                    course.education_systems.map((es) => (
                      <span key={es.id} className="text-xs px-3 py-1 rounded-full bg-white/10 text-concrete-white/80">
                        {localName(es)}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* ── Locked: purchase panel + preview ─────────────────────── */}
          {locked ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 order-2 lg:order-1">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-1 h-5 rounded-full bg-gold" />
                  <h2 className="text-base font-bold text-foreground">{t('course.content')}</h2>
                  <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-full ms-1 flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    {t('course.locked')}
                  </span>
                </div>

                {course.modules.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground border border-dashed border-border rounded-2xl">
                    <Layers className="w-10 h-10 mb-3 opacity-40" />
                    <p className="text-sm">{t('course.noUnits')}</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {course.modules.map((mod, i) => (
                      <LockedModuleCard key={mod.id} module={mod} index={i} />
                    ))}
                  </div>
                )}
              </div>

              <div className="order-1 lg:order-2">
                <div className="lg:sticky lg:top-6">
                  <PurchasePanel course={course} />
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* ── Unlocked: full modules ─────────────────────────── */}
              <div className="flex items-center gap-2 mb-4">
                <div className="w-1 h-5 rounded-full bg-gold" />
                <h2 className="text-base font-bold text-foreground">{t('course.unitsTitle')}</h2>
                {modules && modules.length > 0 && (
                  <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-full ms-1">
                    {t('course.mainUnits', { count: modules.length })}
                  </span>
                )}
              </div>

              {modulesLoading && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 animate-pulse">
                  {[1, 2, 3, 4].map(i => <div key={i} className="h-44 rounded-2xl bg-accent" />)}
                </div>
              )}

              {modules && modules.length === 0 && (
                <div className="flex flex-col items-center justify-center py-16 text-muted-foreground border border-dashed border-border rounded-2xl">
                  <Layers className="w-10 h-10 mb-3 opacity-40" />
                  <p className="text-sm">{t('course.noUnits')}</p>
                </div>
              )}

              {modules && modules.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                  {modules.map((mod, i) => (
                    <ModuleCard key={mod.id} module={mod} index={i} courseId={id} />
                  ))}
                </div>
              )}

              {rootItems.length > 0 && (
                <div className="mt-6 rounded-2xl border border-border bg-card divide-y divide-border">
                  {rootItems.map((node) => (
                    <RootItemRow key={node.placement_id} node={node} courseId={id} />
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </DashboardLayout>
  )
}

const ROOT_ITEM_META: Record<string, { path: string; Icon: typeof Video }> = {
  lecture: { path: 'lectures', Icon: Video },
  document: { path: 'documents', Icon: BookOpen },
  assessment: { path: 'assessments', Icon: ClipboardList },
}

function RootItemRow({ node, courseId }: { node: TreeNode; courseId: number }) {
  const meta = ROOT_ITEM_META[node.kind]
  const { t } = useTranslation()
  if (!meta) return null
  const { Icon } = meta
  return (
    <Link
      to={`/courses/${courseId}/${meta.path}/${node.item.id}`}
      className="flex items-center gap-3 px-5 py-3 hover:bg-accent/40 transition-colors duration-150"
    >
      <Icon className="w-4 h-4 text-astral shrink-0" />
      <span className="flex-1 text-sm font-medium text-foreground truncate">{node.item.title}</span>
      <span className="text-xs text-muted-foreground">{t(`course.kind.${node.kind}`)}</span>
    </Link>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function CourseDetail() {
  return useUiVersion() === 'v2' ? <CourseDetailV2 /> : <CourseDetailV1 />
}
