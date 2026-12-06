import { BookOpen, Search } from 'lucide-react'
import { useState } from 'react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { CourseCard } from '@/components/dashboard/CourseCard'
import { useGetCoursesQuery } from '@/services/coursesApi'
import { useTranslation } from 'react-i18next'
import { useUiVersion } from '@/lib/uiVersion'
import { CoursesPageV2 } from './v2/CoursesPageV2'

function CoursesPageV1() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetCoursesQuery()
  const [query, setQuery] = useState('')

  const filtered = data?.results.filter((c) =>
    c.title.toLowerCase().includes(query.toLowerCase()) ||
    c.description?.toLowerCase().includes(query.toLowerCase())
  ) ?? []

  return (
    <DashboardLayout>
      {/* Page header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-xl font-bold text-foreground">{t('nav.courses')}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {data ? t('courses.available', { count: data.results.length }) : t('common.loading')}
          </p>
        </div>

        {/* Search */}
        <div className="relative w-full sm:w-72">
          <Search className="absolute top-1/2 -translate-y-1/2 start-3 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            placeholder={t('courses.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full h-10 rounded-xl border border-border bg-card ps-9 pe-4 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-gold/40 transition-shadow"
          />
        </div>
      </div>

      {/* Loading */}
      {isLoading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-64 rounded-2xl bg-accent animate-pulse" />
          ))}
        </div>
      )}

      {/* Error */}
      {isError && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">{t('courses.loadError')}</p>
          <p className="text-sm mt-1">{t('common.tryRefresh')}</p>
        </div>
      )}

      {/* Empty */}
      {!isLoading && !isError && filtered.length === 0 && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">
            {query ? t('courses.noResults') : t('courses.none')}
          </p>
          {query && (
            <button
              onClick={() => setQuery('')}
              className="mt-3 text-sm text-gold hover:underline cursor-pointer"
            >
              {t('courses.clearSearch')}
            </button>
          )}
        </div>
      )}

      {/* Grid */}
      {filtered.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((course) => (
            <CourseCard key={course.id} course={course} />
          ))}
        </div>
      )}
    </DashboardLayout>
  )
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function CoursesPage() {
  return useUiVersion() === 'v2' ? <CoursesPageV2 /> : <CoursesPageV1 />
}
