import { useState } from 'react'
import { AccessProblem } from '@/components/LockedNotice'
import { accessExpiredOf, lockedByOf } from '@/lib/lockedBy'
import { useParams, Link } from 'react-router-dom'
import {
  BookOpen, Video, FileText, ClipboardList,
  ChevronDown, ChevronUp, Clock, Layers, ArrowRight, Play, Lock,
} from 'lucide-react'
import { useGetCourseQuery, useGetCourseModuleQuery } from '@/services/coursesApi'

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_URL}${path}`
}
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import type { CourseModule } from '@/types/api'
import { useTranslation } from 'react-i18next'
import { useUiVersion } from '@/lib/uiVersion'
import { ModuleDetailV2 } from './v2/ModuleDetailV2'

const ASSESSMENT_COLOR: Record<string, string> = {
  EXAM: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400',
  QUIZ: 'bg-astral/10 text-astral',
}

function directItemCount(mod: CourseModule) {
  return mod.lecture_count + mod.document_count + mod.assessment_count
}

function totalItemCount(mod: CourseModule): number {
  const direct = directItemCount(mod)
  const fromChildren = mod.children.reduce((acc, c) => acc + totalItemCount(c), 0)
  return direct + fromChildren
}

// ── Content row ──────────────────────────────────────────────────────────────

function ContentRow({
  icon: Icon,
  color,
  label,
  description,
  meta,
  to,
  href,
}: {
  icon: React.ElementType
  color: string
  label: string
  description?: string
  meta?: React.ReactNode
  to?: string
  href?: string
}) {
  const inner = (
    <div className="flex items-center gap-3 px-5 py-3 hover:bg-accent/40 transition-colors duration-150 cursor-pointer group">
      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${color}`}>
        <Icon className="w-3.5 h-3.5" />
      </div>
      <div className="flex-1 min-w-0">
        <span className="text-sm text-foreground group-hover:text-gold transition-colors duration-150 block">{label}</span>
        {description && (
          <span className="text-xs text-muted-foreground line-clamp-1 block mt-0.5">{description}</span>
        )}
      </div>
      {meta && <div className="flex items-center gap-1.5 shrink-0">{meta}</div>}
    </div>
  )

  if (to) return <Link to={to} className="block">{inner}</Link>
  if (href) return <a href={href} target="_blank" rel="noreferrer" className="block">{inner}</a>
  return <div>{inner}</div>
}

// ── Recursive sub-module accordion ───────────────────────────────────────────

function SubModuleNode({ module, depth = 0, courseId }: {
  module: CourseModule
  depth?: number
  courseId: number
}) {
  const [open, setOpen] = useState(false)
  const { t } = useTranslation()
  const hasChildren = module.children.length > 0
  const total = totalItemCount(module)
  const direct = directItemCount(module)
  const isLeaf = !hasChildren

  return (
    <div className={`rounded-2xl overflow-hidden ${
      depth === 0 ? 'border border-border shadow-sm' : 'border border-border/60'
    }`}>
      <button
        onClick={() => setOpen((v) => !v)}
        className={`w-full flex items-center gap-3 px-4 py-3.5 text-start transition-colors duration-200 cursor-pointer ${
          open
            ? depth === 0
              ? 'bg-atlantic text-concrete-white'
              : 'bg-chosen-blue text-concrete-white'
            : depth === 0
              ? 'bg-card hover:bg-accent/60 text-foreground'
              : 'bg-accent/50 hover:bg-accent text-foreground'
        }`}
        aria-expanded={open}
      >
        <div className={`flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center transition-colors duration-200 ${
          open ? 'bg-white/15' : 'bg-accent'
        }`}>
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </div>

        <div className="flex-1 min-w-0 text-start">
          <p className={`font-semibold truncate leading-snug ${depth === 0 ? 'text-base' : 'text-sm'}`}>
            {module.title}
          </p>
          {module.description && (
            <p className={`text-xs mt-0.5 truncate ${open ? 'opacity-70' : 'text-muted-foreground'}`}>
              {module.description}
            </p>
          )}
        </div>

        {total > 0 && (
          <div className={`flex-shrink-0 flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium ${
            open ? 'bg-white/15 text-concrete-white' : 'bg-atlantic/10 text-atlantic'
          }`}>
            {hasChildren ? <Layers className="w-3 h-3" /> : <BookOpen className="w-3 h-3" />}
            {total}
          </div>
        )}

        {/* Mini content type icons (closed state) */}
        {!open && (
          <div className="hidden sm:flex items-center gap-2 text-xs text-muted-foreground flex-shrink-0">
            {module.lecture_count + module.children.reduce((a, c) => a + c.lecture_count, 0) > 0 && (
              <Video className="w-3 h-3 text-astral" />
            )}
            {module.document_count + module.children.reduce((a, c) => a + c.document_count, 0) > 0 && (
              <FileText className="w-3 h-3 text-gold" />
            )}
            {module.assessment_count + module.children.reduce((a, c) => a + c.assessment_count, 0) > 0 && (
              <ClipboardList className="w-3 h-3 text-atlantic" />
            )}
          </div>
        )}
      </button>

      {open && (
        <div className={`${depth === 0 ? 'bg-background' : 'bg-background/80'}`}>
          {hasChildren && (
            <div className="px-3 py-3 space-y-2 border-t border-border/50">
              {module.children.map((child) => (
                <SubModuleNode key={child.id} module={child} depth={depth + 1} courseId={courseId} />
              ))}
            </div>
          )}

          {(isLeaf || direct > 0) && (
            <div className={`divide-y divide-border/50 ${hasChildren ? 'border-t border-border' : 'border-t border-border/50'}`}>
              {module.lectures.map((lec) => (
                <ContentRow
                  key={`lec-${lec.id}`}
                  icon={Play}
                  color="bg-astral/10 text-astral"
                  label={lec.title}
                  description={lec.description || undefined}
                  to={`/courses/${courseId}/lectures/${lec.id}`}
                  meta={
                    lec.duration
                      ? <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md flex items-center gap-1">
                          <Clock className="w-3 h-3" />{t('common.minAbbr', { n: lec.duration })}
                        </span>
                      : undefined
                  }
                />
              ))}

              {module.documents.map((doc) => (
                <ContentRow
                  key={`doc-${doc.id}`}
                  icon={FileText}
                  color="bg-gold/10 text-gold"
                  label={doc.title}
                  description={doc.description || undefined}
                  to={`/courses/${courseId}/documents/${doc.id}`}
                  meta={
                    doc.file
                      ? <span className="text-xs font-semibold text-gold bg-gold/10 px-2.5 py-0.5 rounded-md">{t('module.view')}</span>
                      : <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md">{t('module.unavailable')}</span>
                  }
                />
              ))}

              {module.assessments.map((asmnt) => (
                <ContentRow
                  key={`asmnt-${asmnt.id}`}
                  icon={ClipboardList}
                  color="bg-atlantic/10 text-atlantic"
                  label={asmnt.title}
                  description={asmnt.description || undefined}
                  to={`/courses/${courseId}/assessments/${asmnt.id}`}
                  meta={
                    <>
                      <span className={`text-xs px-2 py-0.5 rounded-md font-medium ${
                        ASSESSMENT_COLOR[asmnt.assessment_type] ?? 'bg-accent text-muted-foreground'
                      }`}>
                        {t(`assessment.type.${asmnt.assessment_type}`, { defaultValue: asmnt.assessment_type })}
                      </span>
                      {asmnt.time_limit && (
                        <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md flex items-center gap-1">
                          <Clock className="w-3 h-3" />{t('common.minAbbr', { n: asmnt.time_limit })}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md">
                        {t('course.questions', { count: asmnt.question_count })}
                      </span>
                    </>
                  }
                />
              ))}

              {direct === 0 && isLeaf && (
                <p className="px-5 py-4 text-sm text-muted-foreground text-center">
                  {t('module.empty')}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Page ────────────────────────────────────────────────────────────────────

function ModuleDetailV1() {
  const { t } = useTranslation()
  const { courseId, moduleId } = useParams<{ courseId: string; moduleId: string }>()
  const cId = Number(courseId)
  const mId = Number(moduleId)

  const { data: course } = useGetCourseQuery(cId)
  const { data: module, isLoading, isError, error } = useGetCourseModuleQuery({ courseId: cId, moduleId: mId })

  const locked = (error as { status?: number } | undefined)?.status === 403
  const refusedByRule = !!lockedByOf(error) || accessExpiredOf(error)   // not "buy the course"
  const hasChildren = (module?.children.length ?? 0) > 0
  const direct = module ? directItemCount(module) : 0

  return (
    <DashboardLayout>
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-5 flex-wrap">
        <Link
          to="/courses"
          className="hover:text-gold transition-colors duration-150 flex items-center gap-1"
        >
          <ArrowRight className="w-4 h-4 ltr:rotate-180" />
          {t('nav.courses')}
        </Link>
        {course && (
          <>
            <span className="opacity-40">/</span>
            <Link
              to={`/courses/${cId}`}
              className="hover:text-gold transition-colors duration-150 truncate max-w-32"
            >
              {course.title}
            </Link>
          </>
        )}
        {module && (
          <>
            <span className="opacity-40">/</span>
            <span className="text-foreground font-medium truncate max-w-40">{module.title}</span>
          </>
        )}
      </nav>

      {/* Loading */}
      {isLoading && (
        <div className="space-y-3 animate-pulse">
          <div className="h-20 bg-accent rounded-2xl" />
          {[1, 2, 3].map(i => <div key={i} className="h-14 bg-accent rounded-2xl" />)}
        </div>
      )}

      {isError && <AccessProblem courseId={cId} error={error} />}
      {isError && locked && !refusedByRule && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-gold/40 rounded-2xl bg-gold/5">
          <Lock className="w-12 h-12 mb-4 text-gold/50" />
          <p className="font-medium text-foreground">{t('module.lockedTitle')}</p>
          <p className="text-sm mt-1">{t('module.lockedBody')}</p>
          <Link
            to={`/courses/${cId}`}
            className="mt-4 h-10 px-5 rounded-xl bg-gold text-chosen-blue font-bold text-sm flex items-center gap-2 hover:brightness-95 transition"
          >
            {t('module.goToPurchase')}
          </Link>
        </div>
      )}

      {isError && !locked && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <Layers className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">{t('module.notFound')}</p>
          <Link to={`/courses/${cId}`} className="mt-3 text-sm text-gold hover:underline">
            {t('lecture.backToCourse')}
          </Link>
        </div>
      )}

      {module && (
        <>
          {/* Module header card */}
          <div className="rounded-2xl overflow-hidden border border-border shadow-sm mb-6">
            {/* Image banner */}
            {module.image ? (
              <div className="h-40 sm:h-52 relative">
                <img
                  src={mediaUrl(module.image)!}
                  alt={module.title}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-atlantic/80 to-transparent" />
              </div>
            ) : null}
            <div className={`bg-gradient-to-br from-atlantic to-chosen-blue p-6 ${module.image ? '' : 'rounded-2xl'}`}>
            <h1 className="text-xl sm:text-2xl font-bold text-concrete-white leading-snug mb-2">
              {module.title}
            </h1>
            {module.description && (
              <p className="text-sm text-concrete-white/70 leading-relaxed">
                {module.description}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 mt-4">
              {hasChildren && (
                <span className="flex items-center gap-1.5 text-xs text-concrete-white/80 bg-white/10 px-3 py-1 rounded-full">
                  <Layers className="w-3.5 h-3.5 text-gold" />
                  {t('course.lessons', { count: module.children.length })}
                </span>
              )}
              {module.lecture_count > 0 && (
                <span className="flex items-center gap-1.5 text-xs text-concrete-white/80 bg-white/10 px-3 py-1 rounded-full">
                  <Video className="w-3.5 h-3.5 text-astral" />
                  {t('course.videos', { count: module.lecture_count })}
                </span>
              )}
              {module.assessment_count > 0 && (
                <span className="flex items-center gap-1.5 text-xs text-concrete-white/80 bg-white/10 px-3 py-1 rounded-full">
                  <ClipboardList className="w-3.5 h-3.5" />
                  {t('course.exercises', { count: module.assessment_count })}
                </span>
              )}
            </div>
            </div>
          </div>

          {/* Sub-modules */}
          {hasChildren && (
            <>
              <div className="flex items-center gap-2 mb-3">
                <div className="w-1 h-5 rounded-full bg-gold" />
                <h2 className="text-base font-bold text-foreground">{t('module.lessons')}</h2>
              </div>
              <div className="space-y-3 mb-4">
                {module.children.map((child) => (
                  <SubModuleNode key={child.id} module={child} depth={0} courseId={cId} />
                ))}
              </div>
            </>
          )}

          {/* Direct content (leaf module) */}
          {direct > 0 && (
            <>
              {hasChildren && (
                <div className="flex items-center gap-2 mb-3 mt-4">
                  <div className="w-1 h-5 rounded-full bg-astral" />
                  <h2 className="text-base font-bold text-foreground">{t('module.direct')}</h2>
                </div>
              )}
              <div className="rounded-2xl overflow-hidden border border-border shadow-sm divide-y divide-border/50">
                {module.lectures.map((lec) => (
                  <ContentRow
                    key={`lec-${lec.id}`}
                    icon={Play}
                    color="bg-astral/10 text-astral"
                    label={lec.title}
                    description={lec.description || undefined}
                    to={`/courses/${cId}/lectures/${lec.id}`}
                    meta={
                      lec.duration
                        ? <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md flex items-center gap-1">
                            <Clock className="w-3 h-3" />{t('common.minAbbr', { n: lec.duration })}
                          </span>
                        : undefined
                    }
                  />
                ))}
                {module.documents.map((doc) => (
                  <ContentRow
                    key={`doc-${doc.id}`}
                    icon={FileText}
                    color="bg-gold/10 text-gold"
                    label={doc.title}
                    description={doc.description || undefined}
                    to={`/courses/${cId}/documents/${doc.id}`}
                    meta={
                      doc.file
                        ? <span className="text-xs font-semibold text-gold bg-gold/10 px-2.5 py-0.5 rounded-md">{t('module.view')}</span>
                        : <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md">{t('module.unavailable')}</span>
                    }
                  />
                ))}
                {module.assessments.map((asmnt) => (
                  <ContentRow
                    key={`asmnt-${asmnt.id}`}
                    icon={ClipboardList}
                    color="bg-atlantic/10 text-atlantic"
                    label={asmnt.title}
                    description={asmnt.description || undefined}
                    to={`/courses/${cId}/assessments/${asmnt.id}`}
                    meta={
                      <>
                        <span className={`text-xs px-2 py-0.5 rounded-md font-medium ${
                          ASSESSMENT_COLOR[asmnt.assessment_type] ?? 'bg-accent text-muted-foreground'
                        }`}>
                          {t(`assessment.type.${asmnt.assessment_type}`, { defaultValue: asmnt.assessment_type })}
                        </span>
                        {asmnt.time_limit && (
                          <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md flex items-center gap-1">
                            <Clock className="w-3 h-3" />{t('common.minAbbr', { n: asmnt.time_limit })}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md">
                          {t('course.questions', { count: asmnt.question_count })}
                        </span>
                      </>
                    }
                  />
                ))}
              </div>
            </>
          )}

          {!hasChildren && direct === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground border border-dashed border-border rounded-2xl">
              <BookOpen className="w-10 h-10 mb-3 opacity-40" />
              <p className="text-sm">{t('module.empty')}</p>
            </div>
          )}
        </>
      )}
    </DashboardLayout>
  )
}

/** ui_v2 = 'v2': the redesigned unit page (v2/ModuleDetailV2); otherwise the current page, unchanged. */
export default function ModuleDetail() {
  return useUiVersion() === 'v2' ? <ModuleDetailV2 /> : <ModuleDetailV1 />
}
