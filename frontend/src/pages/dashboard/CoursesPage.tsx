import { BookOpen, Search } from 'lucide-react'
import { useState } from 'react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { CourseCard } from '@/components/dashboard/CourseCard'
import { useGetCoursesQuery } from '@/services/coursesApi'

export default function CoursesPage() {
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
          <h1 className="text-xl font-bold text-foreground">الكورسات</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {data ? `${data.results.length} كورس متاح` : 'جارٍ التحميل...'}
          </p>
        </div>

        {/* Search */}
        <div className="relative w-full sm:w-72">
          <Search className="absolute top-1/2 -translate-y-1/2 right-3 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            placeholder="ابحث عن كورس..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full h-10 rounded-xl border border-border bg-card pr-9 pl-4 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-gold/40 transition-shadow"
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
          <p className="font-medium">حدث خطأ في تحميل الكورسات</p>
          <p className="text-sm mt-1">حاول تحديث الصفحة</p>
        </div>
      )}

      {/* Empty */}
      {!isLoading && !isError && filtered.length === 0 && (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground border border-dashed border-border rounded-2xl">
          <BookOpen className="w-12 h-12 mb-4 opacity-30" />
          <p className="font-medium">
            {query ? 'لا توجد نتائج للبحث' : 'لا توجد كورسات متاحة حالياً'}
          </p>
          {query && (
            <button
              onClick={() => setQuery('')}
              className="mt-3 text-sm text-gold hover:underline cursor-pointer"
            >
              مسح البحث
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
