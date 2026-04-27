import { useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import {
  BookOpen, Video, FileText, ClipboardList,
  ChevronDown, ChevronUp, Clock, Layers, ArrowRight, Play, Download,
} from 'lucide-react'
import { useGetCourseQuery, useGetCourseModulesQuery } from '@/services/coursesApi'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import type { CourseModule } from '@/types/api'

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

const ASSESSMENT_LABEL: Record<string, string> = {
  EXAM: 'امتحان',
  QUIZ: 'اختبار',
}

const ASSESSMENT_COLOR: Record<string, string> = {
  EXAM: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400',
  QUIZ: 'bg-astral/10 text-astral',
}

// Count all direct content items in a module (not recursive into children)
function directItemCount(mod: CourseModule) {
  return mod.lecture_count + mod.document_count + mod.assessment_count
}

// Count all items recursively (for display on parent modules)
function totalItemCount(mod: CourseModule): number {
  const direct = directItemCount(mod)
  const fromChildren = mod.children.reduce((acc, c) => acc + totalItemCount(c), 0)
  return direct + fromChildren
}

// ── Content items (leaf level) ──────────────────────────────────────────────

function ContentRow({
  icon: Icon,
  color,
  label,
  meta,
  href,
  to,
}: {
  icon: React.ElementType
  color: string
  label: string
  meta?: React.ReactNode
  href?: string
  to?: string
}) {
  const inner = (
    <div className="flex items-center gap-3 px-5 py-3 hover:bg-accent/40 transition-colors duration-150 cursor-pointer group">
      <div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${color}`}>
        <Icon className="w-3.5 h-3.5" />
      </div>
      <span className="text-sm text-foreground flex-1 group-hover:text-gold transition-colors duration-150">{label}</span>
      {meta && <div className="flex items-center gap-1.5 flex-shrink-0">{meta}</div>}
    </div>
  )

  if (to) return <Link to={to} className="block">{inner}</Link>
  if (href) return <a href={href} target="_blank" rel="noreferrer" className="block">{inner}</a>
  return <div>{inner}</div>
}

// ── Recursive Module Node ────────────────────────────────────────────────────

function ModuleNode({ module, depth = 0, defaultOpen = false, courseId }: {
  module: CourseModule
  depth?: number
  defaultOpen?: boolean
  courseId: number
}) {
  const [open, setOpen] = useState(defaultOpen)
  const hasChildren = module.children.length > 0
  const total = totalItemCount(module)
  const direct = directItemCount(module)

  const isTopLevel = depth === 0
  const isLeaf = !hasChildren

  return (
    <div
      className={`rounded-2xl overflow-hidden transition-shadow ${
        isTopLevel
          ? 'border border-border shadow-sm'
          : 'border border-border/60'
      }`}
    >
      {/* Module header */}
      <button
        onClick={() => setOpen((v) => !v)}
        className={`w-full flex items-center gap-3 px-4 py-3.5 text-right transition-colors duration-200 cursor-pointer ${
          open
            ? isTopLevel
              ? 'bg-atlantic text-concrete-white'
              : 'bg-chosen-blue text-concrete-white'
            : isTopLevel
              ? 'bg-card hover:bg-accent/60 text-foreground'
              : 'bg-accent/50 hover:bg-accent text-foreground'
        }`}
        aria-expanded={open}
      >
        {/* Toggle chevron */}
        <div className={`flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center transition-colors duration-200 ${
          open ? 'bg-white/15' : 'bg-accent'
        }`}>
          {open
            ? <ChevronUp className="w-4 h-4" />
            : <ChevronDown className="w-4 h-4" />
          }
        </div>

        {/* Title + description */}
        <div className="flex-1 min-w-0 text-right">
          <p className={`font-semibold truncate leading-snug ${
            isTopLevel ? 'text-base' : 'text-sm'
          }`}>
            {module.title}
          </p>
          {module.description && (
            <p className={`text-xs mt-0.5 truncate ${
              open ? 'opacity-70' : 'text-muted-foreground'
            }`}>
              {module.description}
            </p>
          )}
        </div>

        {/* Item count badge */}
        {total > 0 && (
          <div className={`flex-shrink-0 flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium ${
            open ? 'bg-white/15 text-concrete-white' : 'bg-atlantic/10 text-atlantic'
          }`}>
            {hasChildren ? (
              <Layers className="w-3 h-3" />
            ) : (
              <BookOpen className="w-3 h-3" />
            )}
            {total}
          </div>
        )}

        {/* Mini icons (only on top-level closed) */}
        {isTopLevel && !open && (
          <div className="hidden sm:flex items-center gap-2 text-xs text-muted-foreground flex-shrink-0">
            {module.lecture_count + (module.children.reduce((a, c) => a + c.lecture_count, 0)) > 0 && (
              <span className="flex items-center gap-0.5">
                <Video className="w-3 h-3 text-astral" />
              </span>
            )}
            {module.document_count + (module.children.reduce((a, c) => a + c.document_count, 0)) > 0 && (
              <span className="flex items-center gap-0.5">
                <FileText className="w-3 h-3 text-gold" />
              </span>
            )}
            {module.assessment_count + (module.children.reduce((a, c) => a + c.assessment_count, 0)) > 0 && (
              <span className="flex items-center gap-0.5">
                <ClipboardList className="w-3 h-3 text-atlantic" />
              </span>
            )}
          </div>
        )}
      </button>

      {/* Expanded content */}
      {open && (
        <div className={`${isTopLevel ? 'bg-background' : 'bg-background/80'}`}>
          {/* Sub-modules (children) */}
          {hasChildren && (
            <div className="px-3 py-3 space-y-2 border-t border-border/50">
              {module.children.map((child) => (
                <ModuleNode key={child.id} module={child} depth={depth + 1} courseId={courseId} />
              ))}
            </div>
          )}

          {/* Direct content items (shown when it's a leaf or when module has both children and direct content) */}
          {(isLeaf || direct > 0) && (
            <div className={`divide-y divide-border/50 ${hasChildren ? 'border-t border-border' : 'border-t border-border/50'}`}>
              {module.lectures.map((lec) => (
                <ContentRow
                  key={`lec-${lec.id}`}
                  icon={Play}
                  color="bg-astral/10 text-astral"
                  label={lec.title}
                  to={`/courses/${courseId}/lectures/${lec.id}`}
                  meta={
                    lec.duration
                      ? <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md flex items-center gap-1">
                          <Clock className="w-3 h-3" />{lec.duration} د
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
                  href={doc.file ? `${API_URL}${doc.file}` : undefined}
                  meta={
                    doc.file
                      ? <span className="text-xs font-semibold text-astral bg-astral/10 px-2.5 py-0.5 rounded-md flex items-center gap-1">
                          <Download className="w-3 h-3" /> تحميل
                        </span>
                      : <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md">غير متاح</span>
                  }
                />
              ))}

              {module.assessments.map((asmnt) => (
                <ContentRow
                  key={`asmnt-${asmnt.id}`}
                  icon={ClipboardList}
                  color="bg-atlantic/10 text-atlantic"
                  label={asmnt.title}
                  to={`/courses/${courseId}/assessments/${asmnt.id}`}
                  meta={
                    <>
                      <span className={`text-xs px-2 py-0.5 rounded-md font-medium ${
                        ASSESSMENT_COLOR[asmnt.assessment_type] ?? 'bg-accent text-muted-foreground'
                      }`}>
                        {ASSESSMENT_LABEL[asmnt.assessment_type] ?? asmnt.assessment_type}
                      </span>
                      {asmnt.time_limit && (
                        <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md flex items-center gap-1">
                          <Clock className="w-3 h-3" />{asmnt.time_limit} د
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-md">
                        {asmnt.question_count} سؤال
                      </span>
                    </>
                  }
                />
              ))}

              {direct === 0 && isLeaf && (
                <p className="px-5 py-4 text-sm text-muted-foreground text-center">
                  لا يوجد محتوى في هذه الوحدة بعد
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

export default function CourseDetail() {
  const { courseId } = useParams<{ courseId: string }>()
  const id = Number(courseId)

  const { data: course, isLoading: courseLoading, isError: courseError } = useGetCourseQuery(id)
  const { data: modules, isLoading: modulesLoading } = useGetCourseModulesQuery(id)

  const thumbnailSrc = course?.thumbnail ? `${API_URL}${course.thumbnail}` : null

  return (
    <DashboardLayout>
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-5">
        <Link
          to="/courses"
          className="hover:text-gold transition-colors duration-150 cursor-pointer flex items-center gap-1"
        >
          <ArrowRight className="w-4 h-4" />
          الكورسات
        </Link>
        {course && (
          <>
            <span className="opacity-40">/</span>
            <span className="text-foreground font-medium truncate max-w-48">{course.title}</span>
          </>
        )}
      </nav>

      {/* Loading skeleton */}
      {courseLoading && (
        <div className="space-y-4 animate-pulse">
          <div className="h-52 bg-accent rounded-2xl" />
          <div className="space-y-3 mt-6">
            {[1, 2, 3].map(i => <div key={i} className="h-14 bg-accent rounded-2xl" />)}
          </div>
        </div>
      )}

      {courseError && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">الكورس غير موجود</p>
          <Link to="/courses" className="mt-3 text-sm text-gold hover:underline cursor-pointer">
            العودة للكورسات
          </Link>
        </div>
      )}

      {course && (
        <>
          {/* ── Hero card ─────────────────────────────────────────────── */}
          <div className="rounded-2xl overflow-hidden border border-border shadow-sm mb-8">
            <div className="flex flex-col sm:flex-row">
              {/* Thumbnail */}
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

              {/* Info panel */}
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

                {/* Badges */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex items-center gap-1.5 text-xs text-concrete-white/80 bg-white/10 px-3 py-1 rounded-full">
                    <Layers className="w-3.5 h-3.5 text-gold" />
                    {course.module_count} وحدة
                  </span>

                  {course.english_level_name && (
                    <span className="text-xs font-bold px-3 py-1 rounded-full bg-gold text-chosen-blue">
                      {course.english_level_name}
                    </span>
                  )}

                  {course.is_for_all_systems ? (
                    <span className="text-xs font-semibold px-3 py-1 rounded-full bg-astral/30 text-concrete-white border border-astral/40">
                      لجميع الطلاب
                    </span>
                  ) : (
                    course.education_systems.map((es) => (
                      <span key={es.id} className="text-xs px-3 py-1 rounded-full bg-white/10 text-concrete-white/80">
                        {es.name_ar}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* ── Modules section ──────────────────────────────────────── */}
          <div className="flex items-center gap-2 mb-4">
            <div className="w-1 h-5 rounded-full bg-gold" />
            <h2 className="text-base font-bold text-foreground">الدروس</h2>
            {modules && modules.length > 0 && (
              <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-full mr-1">
                {modules.length} وحدة رئيسية
              </span>
            )}
          </div>

          {modulesLoading && (
            <div className="space-y-3 animate-pulse">
              {[1, 2, 3].map(i => <div key={i} className="h-14 rounded-2xl bg-accent" />)}
            </div>
          )}

          {modules && modules.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground border border-dashed border-border rounded-2xl">
              <Layers className="w-10 h-10 mb-3 opacity-40" />
              <p className="text-sm">لا توجد وحدات في هذا الكورس بعد</p>
            </div>
          )}

          {modules && modules.length > 0 && (
            <div className="space-y-3">
              {modules.map((mod) => (
                <ModuleNode key={mod.id} module={mod} depth={0} courseId={id} />
              ))}
            </div>
          )}
        </>
      )}
    </DashboardLayout>
  )
}
