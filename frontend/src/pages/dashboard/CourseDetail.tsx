import { useParams, Link } from 'react-router-dom'
import {
  BookOpen, Video, ClipboardList,
  Layers, ArrowRight, Play,
} from 'lucide-react'
import { useGetCourseQuery, useGetCourseModulesQuery } from '@/services/coursesApi'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import type { CourseModule } from '@/types/api'

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_URL}${path}`
}

const CARD_GRADIENTS = [
  'from-atlantic to-chosen-blue',
  'from-chosen-blue to-astral',
  'from-astral to-atlantic',
  'from-[#1a3a5c] to-chosen-blue',
  'from-atlantic to-[#1a4a6c]',
  'from-[#0d2137] to-astral',
]

function totalLectureCount(mod: CourseModule): number {
  return mod.lecture_count + mod.children.reduce((acc, c) => acc + totalLectureCount(c), 0)
}

function totalAssessmentCount(mod: CourseModule): number {
  return mod.assessment_count + mod.children.reduce((acc, c) => acc + totalAssessmentCount(c), 0)
}

// ── Module Card ──────────────────────────────────────────────────────────────

function ModuleCard({ module, index, courseId }: {
  module: CourseModule
  index: number
  courseId: number
}) {
  const gradient = CARD_GRADIENTS[index % CARD_GRADIENTS.length]
  const lectures = totalLectureCount(module)
  const assessments = totalAssessmentCount(module)

  return (
    <Link
      to={`/courses/${courseId}/modules/${module.id}`}
      className="group w-full text-right rounded-2xl overflow-hidden border border-border transition-all duration-200 shadow-sm hover:shadow-md hover:border-gold/50 block"
    >
      {/* Cover */}
      <div className={`relative bg-gradient-to-br ${gradient} h-32 flex items-end`}>
        {module.image && (
          <img
            src={mediaUrl(module.image)!}
            alt={module.title}
            className="absolute inset-0 w-full h-full object-cover"
          />
        )}
        {!module.image && (
          <span className="absolute top-2 left-3 text-6xl font-black text-white/10 leading-none select-none">
            {index + 1}
          </span>
        )}
        <div className="absolute top-3 right-3 flex gap-1.5">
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
            الوحدة {index + 1}
          </p>
        </div>
      </div>

      {/* Info */}
      <div className="bg-card p-3 text-right">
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
                {lectures} فيديو
              </span>
            )}
            {assessments > 0 && (
              <span className="flex items-center gap-1">
                <ClipboardList className="w-3 h-3 text-atlantic" />
                {assessments} تمرين
              </span>
            )}
            {module.children.length > 0 && (
              <span className="flex items-center gap-1">
                <Layers className="w-3 h-3 text-gold" />
                {module.children.length} درس
              </span>
            )}
          </div>
        )}
      </div>
    </Link>
  )
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function CourseDetail() {
  const { courseId } = useParams<{ courseId: string }>()
  const id = Number(courseId)

  const { data: course, isLoading: courseLoading, isError: courseError } = useGetCourseQuery(id)
  const { data: modules, isLoading: modulesLoading } = useGetCourseModulesQuery(id)

  const thumbnailSrc = mediaUrl(course?.thumbnail)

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
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 mt-6">
            {[1, 2, 3, 4].map(i => <div key={i} className="h-44 bg-accent rounded-2xl" />)}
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
            <h2 className="text-base font-bold text-foreground">الوحدات</h2>
            {modules && modules.length > 0 && (
              <span className="text-xs text-muted-foreground bg-accent px-2 py-0.5 rounded-full mr-1">
                {modules.length} وحدة رئيسية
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
              <p className="text-sm">لا توجد وحدات في هذا الكورس بعد</p>
            </div>
          )}

          {modules && modules.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {modules.map((mod, i) => (
                <ModuleCard key={mod.id} module={mod} index={i} courseId={id} />
              ))}
            </div>
          )}
        </>
      )}
    </DashboardLayout>
  )
}
