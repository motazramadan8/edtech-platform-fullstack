import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { BookOpen, Search } from 'lucide-react'
import { DashboardLayout } from '@/components/dashboard/DashboardLayout'
import { Button, EmptyState, PageHeader, Skeleton } from '@/components/kit'
import { useGetCoursesQuery } from '@/services/coursesApi'
import type { CourseList } from '@/types/api'
import { CourseCardV2, CourseGrid } from './CourseCardV2'

/**
 * /courses in the redesign (ui_v2, §3.1). The same single call as the current page (/api/courses/) and the same
 * search: it filters the list already loaded, never the server (§5, decision 9). The search text lives in the URL
 * (`?search=…`), so the top bar's search field lands here already filtered. The student's own courses come
 * first; course progress is not on this page because this page does not load the overview (§4.4).
 */
export function CoursesPageV2() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useGetCoursesQuery()
  const [params, setParams] = useSearchParams()
  const query = params.get('search') ?? ''
  const setQuery = (value: string) => setParams(value ? { search: value } : {}, { replace: true })

  const q = query.toLowerCase()
  const filtered = data?.results.filter((c) =>
    c.title.toLowerCase().includes(q) || c.description?.toLowerCase().includes(q),
  ) ?? []
  const mine = filtered.filter((c) => c.is_enrolled)
  const others = filtered.filter((c) => !c.is_enrolled)
  const grouped = mine.length > 0 && others.length > 0

  return (
    <DashboardLayout>
      <div data-screen="courses-v2" className="flex flex-col gap-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <PageHeader
            title={t('nav.courses')}
            meta={<span>{data ? t('courses.available', { count: data.results.length }) : t('common.loading')}</span>}
          />
          <label className="flex h-[52px] w-full items-center gap-2.5 rounded-full bg-ui-card px-5 text-ui-ink-muted focus-within:outline-2 focus-within:outline-ui-primary-ink md:max-w-[380px]">
            <Search aria-hidden="true" className="h-5 w-5 flex-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('courses.search')}
              aria-label={t('courses.search')}
              className="min-w-0 flex-1 border-0 bg-transparent text-[15px] text-ui-ink outline-none placeholder:text-ui-ink-muted"
            />
          </label>
        </div>

        {isLoading && (
          <CourseGrid className="xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-72 rounded-3xl" />)}
          </CourseGrid>
        )}

        {isError && (
          <EmptyState icon={<BookOpen className="h-7 w-7" />} title={t('courses.loadError')}
            action={<p className="m-0 text-sm text-ui-ink-muted">{t('common.tryRefresh')}</p>} />
        )}

        {!isLoading && !isError && filtered.length === 0 && (
          <EmptyState
            icon={<BookOpen className="h-7 w-7" />}
            title={query ? t('courses.noResults') : t('courses.none')}
            action={query ? <Button variant="outline" onClick={() => setQuery('')}>{t('courses.clearSearch')}</Button> : undefined}
          />
        )}

        {grouped ? (
          <>
            <Group id="courses-mine" title={t('home.myCourses')} courses={mine} />
            <Group id="courses-more" title={t('courses.more')} courses={others} />
          </>
        ) : (
          filtered.length > 0 && <Grid courses={filtered} />
        )}
      </div>
    </DashboardLayout>
  )
}

function Grid({ courses }: { courses: CourseList[] }) {
  return (
    <CourseGrid className="xl:grid-cols-3">
      {courses.map((course) => <CourseCardV2 key={course.id} course={course} />)}
    </CourseGrid>
  )
}

function Group({ id, title, courses }: { id: string; title: string; courses: CourseList[] }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="m-0 font-ui-display text-[22px] font-bold text-ui-ink">{title}</h2>
      <Grid courses={courses} />
    </section>
  )
}
