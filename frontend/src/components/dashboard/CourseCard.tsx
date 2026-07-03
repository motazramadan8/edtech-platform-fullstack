import { Link } from 'react-router-dom'
import { BookOpen, Layers, Tag, ArrowLeft } from 'lucide-react'
import type { CourseList } from '@/types/api'

const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_URL}${path}`
}

interface Props {
  course: CourseList
}

export function CourseCard({ course }: Props) {
  const thumbnailSrc = mediaUrl(course.thumbnail)

  return (
    <Link
      to={`/courses/${course.id}`}
      className="group flex flex-col rounded-2xl border border-border bg-card overflow-hidden shadow-sm hover:shadow-lg hover:-translate-y-1 transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
    >
      {/* Thumbnail */}
      <div className="relative h-44 bg-accent overflow-hidden flex-shrink-0">
        {thumbnailSrc ? (
          <img
            src={thumbnailSrc}
            alt={course.title}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-atlantic/10 to-astral/10">
            <BookOpen className="w-14 h-14 text-atlantic/30" />
          </div>
        )}

        {/* Overlay gradient on hover */}
        <div className="absolute inset-0 bg-gradient-to-t from-chosen-blue/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200" />

        {/* English level badge */}
        {course.english_level_name && (
          <span className="absolute top-3 right-3 text-xs font-bold px-2.5 py-1 rounded-full bg-gold text-chosen-blue shadow-sm">
            {course.english_level_name}
          </span>
        )}

        {/* Arrow icon on hover */}
        <div className="absolute bottom-3 left-3 w-8 h-8 rounded-full bg-gold flex items-center justify-center opacity-0 group-hover:opacity-100 translate-y-2 group-hover:translate-y-0 transition-all duration-200 shadow-md">
          <ArrowLeft className="w-4 h-4 text-chosen-blue" />
        </div>
      </div>

      {/* Body */}
      <div className="flex flex-col flex-1 p-5 gap-3">
        <h3 className="font-bold text-base text-foreground line-clamp-2 leading-snug group-hover:text-gold transition-colors duration-200">
          {course.title}
        </h3>

        {course.description && (
          <p className="text-sm text-muted-foreground line-clamp-2 leading-relaxed">
            {course.description}
          </p>
        )}

        {/* Footer */}
        <div className="mt-auto pt-3 border-t border-border flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
          <span className="flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-astral flex-shrink-0" />
            <span>{course.module_count} وحدة</span>
          </span>

          {course.is_for_all_systems ? (
            <span className="flex items-center gap-1.5 text-gold font-semibold">
              <Tag className="w-3.5 h-3.5 flex-shrink-0" />
              لجميع الطلاب
            </span>
          ) : (
            course.education_systems.slice(0, 2).map((es) => (
              <span key={es.id} className="flex items-center gap-1">
                <Tag className="w-3.5 h-3.5 text-astral flex-shrink-0" />
                {es.name_ar}
              </span>
            ))
          )}
        </div>
      </div>
    </Link>
  )
}
