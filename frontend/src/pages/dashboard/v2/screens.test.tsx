/**
 * The redesigned home, courses and course screens (ui_v2): they render from fixture data, link to the same
 * routes as the current screens, call the same queries with the same skip rules, keep the cart / purchase paths,
 * and the current screens still render when ui_v2 is off.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Course, CourseList, CourseModule, FamilyAttempt, ParentCourseProgress, TreeNode } from '@/types/api'

const state = vi.hoisted(() => ({
  cart: true,
  features: ['exams', 'online_sales'] as string[],
  courses: undefined as unknown,
  overview: undefined as unknown,
  course: undefined as unknown,
  modules: undefined as unknown,
  tree: undefined as unknown,
}))
const addToCart = vi.hoisted(() => vi.fn())
const queries = vi.hoisted(() => ({
  courses: vi.fn(), overview: vi.fn(), course: vi.fn(), modules: vi.fn(), tree: vi.fn(),
}))

vi.mock('@/services/featuresApi', () => ({ useFeaturesQuery: () => ({ data: state.features, isLoading: false }) }))
vi.mock('@/lib/flags', () => ({ useFlag: (name: string) => (name === 'cart' ? state.cart : false) }))
vi.mock('@/components/dashboard/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div>,
}))
vi.mock('@/services/paymentsApi', () => ({ useAddToCartMutation: () => [addToCart, { isLoading: false }] }))
vi.mock('@/services/resultsApi', () => ({
  useGetMyOverviewQuery: (...a: unknown[]) => { queries.overview(...a); return { data: state.overview } },
}))
vi.mock('@/services/coursesApi', () => ({
  useGetCoursesQuery: (...a: unknown[]) => { queries.courses(...a); return { data: state.courses, isLoading: false, isError: false } },
  useGetCourseQuery: (...a: unknown[]) => { queries.course(...a); return { data: state.course, isLoading: false, isError: false } },
  useGetCourseModulesQuery: (...a: unknown[]) => {
    queries.modules(...a)
    const skip = (a[1] as { skip?: boolean } | undefined)?.skip
    return { data: skip ? undefined : state.modules, isLoading: false }
  },
  useGetCourseTreeQuery: (...a: unknown[]) => {
    queries.tree(...a)
    const skip = (a[1] as { skip?: boolean } | undefined)?.skip
    return { data: skip ? undefined : state.tree }
  },
}))

import i18n from '@/i18n'
import { UiVersionContext, type UiVersion } from '@/lib/uiVersion'
import Dashboard from '../Dashboard'
import CoursesPage from '../CoursesPage'
import CourseDetail from '../CourseDetail'

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────────────────
const NOW = '2026-01-15T09:00:00Z'
const course = (id: number, title: string, extra: Partial<CourseList> = {}): CourseList => ({
  id, title, description: `${title} description`, thumbnail: null, price: '300.00', is_free: false,
  has_access: true, is_enrolled: true, in_cart: false, is_for_all_systems: true, education_systems: [],
  english_level: null, english_level_name: null, order: id, module_count: 3, top_module_count: 3, lecture_count: 12,
  audiences: [], modules_preview: [], created_at: NOW, ...extra,
})
const progress = (id: number, title: string, watched: number, total: number, last: string | null): ParentCourseProgress => ({
  course_id: id, title, thumbnail: null, lectures_watched: watched, total_lectures: total,
  completion_pct: Math.round((watched / total) * 100), visit_count: 1, watch_time_minutes: 0, last_accessed: last,
})
const result = (id: number, title: string, pct: number): FamilyAttempt => ({
  id, assessment_id: id, title, type: 'QUIZ', course_id: 1, course_title: 'Course A', submitted_at: NOW,
  duration_seconds: 60, grade_pct: pct, auto_pct: pct, marks_awarded: '1', total_marks: '1', review_status: 'AUTO',
  pending_count: 0, teacher_feedback: '', reviewed_at: null, reviewed_by: null, answers_hidden: false,
})
const COURSES = [
  course(1, 'Course A'), course(2, 'Course B'),
  course(3, 'Course C', { is_enrolled: false, has_access: false }),
  course(4, 'Course D', { is_enrolled: false, has_access: false, in_cart: true }),
]
const OVERVIEW = {
  courses_current: 2, courses_completed: 1, lectures_watched: 9, lectures_total: 24, completion_pct: 37.5,
  this_week: [1, 0, 2, 1, 0, 0, 0], last_week: [0, 1, 1, 0, 2, 0, 1],
  courses: [progress(1, 'Course A', 7, 12, '2026-01-10T09:00:00Z'), progress(2, 'Course B', 2, 12, '2026-01-14T09:00:00Z')],
  pending_reviews: 1, latest_results: [result(7, 'Quiz seven', 82)], shared_notes: 0,
}
const mod = (id: number, title: string, extra: Partial<CourseModule> = {}): CourseModule => ({
  id, title, description: '', image: null, order: id, lecture_count: 2, document_count: 0, assessment_count: 1,
  lectures: [], documents: [], assessments: [], children: [], items: [], ...extra,
})
const node = (placement_id: number, kind: TreeNode['kind'], id: number, title: string): TreeNode => ({
  placement_id, kind, order: placement_id, item: { id, title }, children: [],
})
const detail = (extra: Partial<Course> = {}): Course => ({
  ...course(5, 'Course E'),
  modules: [{ id: 51, title: 'Unit one', description: '', image: null, order: 1, lecture_count: 3, document_count: 0, assessment_count: 1 }],
  ...extra,
})

function renderAt(pathName: string, element: React.ReactNode, version: UiVersion = 'v2', routePath = pathName) {
  return render(
    <UiVersionContext.Provider value={version}>
      <MemoryRouter initialEntries={[pathName]}>
        <Routes>
          <Route path={routePath} element={element} />
          <Route path="/checkout" element={<p>at checkout</p>} />
          <Route path="/cart" element={<p>at cart</p>} />
        </Routes>
      </MemoryRouter>
    </UiVersionContext.Provider>,
  )
}
const hrefs = (root: HTMLElement = document.body) => within(root).queryAllByRole('link').map((a) => a.getAttribute('href'))

beforeEach(() => {
  state.cart = true
  state.features = ['exams', 'online_sales']
  state.courses = { count: COURSES.length, next: null, previous: null, results: COURSES }
  state.overview = OVERVIEW
  state.course = detail()
  state.modules = [mod(51, 'Unit one', { children: [mod(511, 'Lesson group')] }), mod(52, 'Unit two')]
  state.tree = { course_id: 5, has_access: true, items: [
    node(1, 'module', 51, 'Unit one'), node(2, 'lecture', 61, 'Root lecture'),
    node(3, 'document', 62, 'Root document'), node(4, 'assessment', 63, 'Root quiz'),
  ] }
  addToCart.mockReset().mockReturnValue({ unwrap: () => Promise.resolve() })
  Object.values(queries).forEach((q) => q.mockClear())
})
afterEach(cleanup)

// ── home ──────────────────────────────────────────────────────────────────────────────────────────────────
describe('home (/dashboard)', () => {
  it('v2 renders from the two current calls; "continue" opens the latest course; links keep their routes', () => {
    const { container } = renderAt('/dashboard', <Dashboard />)
    expect(container.querySelector('[data-screen="home-v2"]')).not.toBeNull()
    expect(queries.courses).toHaveBeenCalled()
    expect(queries.overview).toHaveBeenCalledWith({ v: 2 })   // only the v2 home asks for the extra keys
    // continue: course 2 has the latest last_accessed
    expect(screen.getByRole('link', { name: i18n.t('home.continue') })).toHaveAttribute('href', '/courses/2')
    // the student's own courses, each card opening its course; "view all" and results keep their targets
    expect(screen.getByRole('heading', { name: i18n.t('home.myCourses') })).toBeInTheDocument()
    const links = hrefs()
    expect(links).toEqual(expect.arrayContaining(['/courses', '/courses/1', '/courses/2', '/results']))
    expect(links.every((h) => /^\/(courses(\/\d+)?|results)$/.test(h ?? ''))).toBe(true)
    // stats from the overview, labelled "opened" until data PR D4
    expect(screen.getAllByText(i18n.t('home.lessonsOpened')).length).toBeGreaterThan(0)
    expect(screen.getByText('Quiz seven')).toBeInTheDocument()
    expect(screen.getByText(i18n.t('home.pendingGrading', { count: 1 }))).toBeInTheDocument()
    // course progress on the card comes from the overview
    expect(screen.getAllByRole('progressbar', { name: i18n.t('home.lessonsOpened') }).length).toBeGreaterThan(1)
  })

  it('an expired course is never the one to continue: the API names the open one, or none', () => {
    const hero = () => document.querySelector('[data-continue]')!.parentElement!
    state.overview = { ...OVERVIEW, continue_lecture: null, continue_course_id: 1 }   // course 2 was used last, but ended
    renderAt('/dashboard', <Dashboard />)
    expect(screen.getByRole('link', { name: i18n.t('home.continue') })).toHaveAttribute('href', '/courses/1')
    expect(hero().textContent).toContain('Course A')
    expect(hero().textContent).not.toContain('Course B')
    cleanup()
    state.overview = { ...OVERVIEW, continue_lecture: null, continue_course_id: null }
    renderAt('/dashboard', <Dashboard />)
    expect(hero().textContent).not.toMatch(/Course [AB]/)
    expect(screen.getByRole('link', { name: i18n.t('home.browse') })).toHaveAttribute('href', '/courses')
  })

  it('v2 without any opened course: the hero offers the courses list, never a made-up "continue"', () => {
    state.overview = { ...OVERVIEW, courses: [], latest_results: [] }
    renderAt('/dashboard', <Dashboard />)
    expect(screen.queryByRole('link', { name: i18n.t('home.continue') })).toBeNull()
    expect(screen.getByRole('link', { name: i18n.t('home.browse') })).toHaveAttribute('href', '/courses')
    expect(screen.queryByText(i18n.t('home.latestResults'))).toBeNull()
  })

  it('with side content (progress, results, activity) the home has its side column', () => {
    const { container } = renderAt('/dashboard', <Dashboard />)
    expect(container.querySelector('[data-screen="home-v2"]')).toHaveAttribute('data-side', 'on')
    expect(screen.getByRole('complementary')).toBeInTheDocument()
    expect(container.querySelector('[data-screen="home-v2"]')?.className).toContain('xl:grid-cols-[minmax(0,1fr)_340px]')
  })

  it('a new student (no lectures, results or activity yet): no side column, the main column takes the full width', () => {
    state.overview = {
      ...OVERVIEW, lectures_watched: 0, lectures_total: 0, completion_pct: 0, courses: [], latest_results: [],
      pending_reviews: 0, this_week: [0, 0, 0, 0, 0, 0, 0], last_week: [0, 0, 0, 0, 0, 0, 0],
    }
    const { container } = renderAt('/dashboard', <Dashboard />)
    const root = container.querySelector('[data-screen="home-v2"]')
    expect(root).toHaveAttribute('data-side', 'off')
    expect(root?.className).not.toContain('grid-cols-[')
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(screen.queryByText(i18n.t('home.progress'))).toBeNull()
    expect(screen.queryByText(i18n.t('home.activity'))).toBeNull()
    // the main column still shows the courses and the stats
    expect(hrefs()).toEqual(expect.arrayContaining(['/courses/1', '/courses/2']))
    expect(screen.getAllByText(i18n.t('home.lessonsOpened')).length).toBeGreaterThan(0)
  })

  it('results alone are enough for the side column', () => {
    state.overview = { ...OVERVIEW, lectures_total: 0, this_week: [0, 0, 0, 0, 0, 0, 0], last_week: [0, 0, 0, 0, 0, 0, 0] }
    renderAt('/dashboard', <Dashboard />)
    const side = screen.getByRole('complementary')
    expect(within(side).getByText('Quiz seven')).toBeInTheDocument()
    expect(within(side).queryByText(i18n.t('home.progress'))).toBeNull()
  })

  it('student_tracking off: no week activity in the answer, so no activity card (v2) or chart (v1); the rest stays', () => {
    state.overview = Object.fromEntries(Object.entries(OVERVIEW).filter(([k]) => k !== 'this_week' && k !== 'last_week'))
    renderAt('/dashboard', <Dashboard />)
    expect(screen.queryByText(i18n.t('home.activity'))).toBeNull()
    expect(screen.getByText(i18n.t('home.progress'))).toBeInTheDocument()
    cleanup()
    renderAt('/dashboard', <Dashboard />, 'v1')
    expect(screen.queryByText(i18n.t('home.activity'))).toBeNull()
    expect(screen.getByText(i18n.t('home.suggested'))).toBeInTheDocument()
  })

  it('home fields (plan PR 8): greeting by name, continue a lecture, to-do, average, study time, marks', () => {
    state.overview = {
      ...OVERVIEW, first_name: 'Fixture', avg_pct: 86.4, study_minutes_week: 570,
      continue_lecture: { course_id: 2, course_title: 'Course B', lecture_id: 31, title: 'Lesson four' },
      todo: [{ assessment_id: 41, course_id: 2, course_title: 'Course B', title: 'Unit exam', type: 'EXAM', questions: 20 }],
      latest_results: [{ ...result(7, 'Quiz seven', 90), marks_awarded: '18', total_marks: '20' },
        { ...result(8, 'Quiz eight', 75), marks_awarded: '3', total_marks: '10', review_status: 'PENDING', pending_count: 1 }],
    }
    const { container } = renderAt('/dashboard', <Dashboard />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(i18n.t('home.hello', { name: 'Fixture' }))
    const cta = container.querySelector('[data-continue]')!
    expect(cta).toHaveAttribute('data-continue', 'lecture')
    expect(cta).toHaveAttribute('href', '/courses/2/lectures/31')
    expect(cta).toHaveTextContent(i18n.t('home.continueLesson', { title: 'Lesson four' }))
    const todo = container.querySelector('[data-home-todo]') as HTMLElement
    expect(within(todo).getByRole('link', { name: /Unit exam/ })).toHaveAttribute('href', '/courses/2/assessments/41')
    expect(within(todo).getByText(new RegExp(i18n.t('home.todoQuestions', { count: 20 })))).toBeInTheDocument()
    expect(screen.getByText('86%')).toBeInTheDocument()
    expect(screen.getByText(i18n.t('home.hours', { count: 9.5 }))).toBeInTheDocument()
    expect(screen.getByText('18 / 20')).toBeInTheDocument() // graded: marks, like the board
    expect(screen.getByText('75%')).toBeInTheDocument() // awaiting the teacher: the percentage, never "3 / 10"
    expect(screen.queryByText(i18n.t('home.current'))).toBeNull()
  })

  it('an older API without the home fields: the home shows less, nothing made up', () => {
    const { container } = renderAt('/dashboard', <Dashboard />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(i18n.t('home.pickUp'))
    expect(container.querySelector('[data-continue]')).toHaveAttribute('data-continue', 'course')
    expect(container.querySelector('[data-home-todo]')).toBeNull()
    expect(screen.queryByText(i18n.t('home.studyTime'))).toBeNull()
    expect(screen.queryByText(i18n.t('home.average'))).toBeNull()
  })

  it('ui_v2 off renders the current home', () => {
    const { container } = renderAt('/dashboard', <Dashboard />, 'v1')
    expect(container.querySelector('[data-screen]')).toBeNull()
    expect(screen.getByText(i18n.t('home.suggested'))).toBeInTheDocument()
  })
})

// ── courses ───────────────────────────────────────────────────────────────────────────────────────────────
describe('courses (/courses)', () => {
  it('v2: own courses first, every card opens its course; no search field of its own (the top bar has it)', () => {
    const { container } = renderAt('/courses', <CoursesPage />)
    expect(container.querySelector('[data-screen="courses-v2"]')).not.toBeNull()
    expect(queries.overview).not.toHaveBeenCalled() // no extra call on this page
    expect(screen.getByRole('heading', { name: i18n.t('home.myCourses') })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: i18n.t('courses.more') })).toBeInTheDocument()
    expect(hrefs()).toEqual(['/courses/1', '/courses/2', '/courses/3', '/courses/4'])
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('v2 filters the loaded list by ?search= (what the top bar search sets)', () => {
    renderAt('/courses?search=course%20c', <CoursesPage />, 'v2', '/courses')
    expect(hrefs()).toEqual(['/courses/3'])
  })

  it('v2 with no match: "clear search" removes ?search= and shows every course again', () => {
    renderAt('/courses?search=nothing%20like%20it', <CoursesPage />, 'v2', '/courses')
    expect(screen.getByText(i18n.t('courses.noResults'))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('courses.clearSearch') }))
    expect(hrefs()).toHaveLength(4)
  })

  it('a locked card subscribes like the current card: add to cart, then checkout', async () => {
    renderAt('/courses', <CoursesPage />)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('course.subscribe') }))
    await waitFor(() => expect(screen.getByText('at checkout')).toBeInTheDocument())
    expect(addToCart).toHaveBeenCalledWith(3)
  })

  it('a locked card already in the cart goes straight to checkout, adding nothing', async () => {
    renderAt('/courses', <CoursesPage />)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('course.inCartCheckout') }))
    await waitFor(() => expect(screen.getByText('at checkout')).toBeInTheDocument())
    expect(addToCart).not.toHaveBeenCalled()
  })

  it('online_sales off (flags PR 6): the cards stay, with no way to buy, in both versions', () => {
    state.features = ['exams']
    for (const v of ['v2', 'v1'] as const) {
      renderAt('/courses', <CoursesPage />, v)
      expect(screen.queryByRole('button', { name: i18n.t('course.subscribe') })).toBeNull()
      expect(screen.queryByRole('button', { name: i18n.t('course.inCartCheckout') })).toBeNull()
      expect(screen.getAllByRole('link').some((a) => a.getAttribute('href') === '/courses/3')).toBe(true)
      cleanup()
    }
  })

  it('ui_v2 off renders the current list', () => {
    const { container } = renderAt('/courses', <CoursesPage />, 'v1')
    expect(container.querySelector('[data-screen]')).toBeNull()
    expect(screen.getByPlaceholderText(i18n.t('courses.search'))).toBeInTheDocument()
    expect(screen.getAllByText(i18n.t('course.enter')).length).toBe(COURSES.length)
  })
})

// ── course detail ─────────────────────────────────────────────────────────────────────────────────────────
describe('course (/courses/:courseId)', () => {
  const at = (version: UiVersion = 'v2') => renderAt('/courses/5', <CourseDetail />, version, '/courses/:courseId')

  it('v2 unlocked: units and root items link exactly where the current page links', () => {
    const { container } = at()
    expect(container.querySelector('[data-screen="course-v2"]')).not.toBeNull()
    expect(queries.course).toHaveBeenCalledWith(5)
    expect(queries.modules).toHaveBeenLastCalledWith(5, { skip: false })
    expect(queries.tree).toHaveBeenLastCalledWith(5, { skip: false })
    expect(screen.getByRole('heading', { level: 1, name: 'Course E' })).toBeInTheDocument()
    expect(hrefs()).toEqual([
      '/courses', '/courses', // back button and breadcrumb
      '/courses/5/modules/51', '/courses/5/modules/52',
      '/courses/5/lectures/61', '/courses/5/documents/62', '/courses/5/assessments/63',
    ])
    expect(container.querySelector('[data-purchase-panel]')).toBeNull()
  })

  it('v2 locked: no gated call, the units preview without links, and the purchase panel', () => {
    state.course = detail({ has_access: false, is_enrolled: false })
    const { container } = at()
    expect(queries.modules).toHaveBeenLastCalledWith(5, { skip: true })
    expect(queries.tree).toHaveBeenLastCalledWith(5, { skip: true })
    expect(screen.getByText('Unit one')).toBeInTheDocument()
    expect(hrefs()).toEqual(['/courses', '/courses'])
    expect(container.querySelector('[data-purchase-panel]')).not.toBeNull()
    expect(screen.getByRole('button', { name: i18n.t('purchase.addToCart') })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: i18n.t('purchase.buyNow') })).toBeInTheDocument()
  })

  it('cart flag off hides add-to-cart; buy now stays and goes through the same path', async () => {
    state.cart = false
    state.course = detail({ has_access: false, is_enrolled: false })
    at()
    expect(screen.queryByRole('button', { name: i18n.t('purchase.addToCart') })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('purchase.buyNow') }))
    await waitFor(() => expect(screen.getByText('at checkout')).toBeInTheDocument())
    expect(addToCart).toHaveBeenCalledWith(5)
  })

  it('online_sales off (flags PR 6): the locked course page stays, without the purchase panel, in both versions', () => {
    state.features = ['exams']
    state.course = detail({ has_access: false, is_enrolled: false })
    for (const v of ['v2', 'v1'] as const) {
      const { container } = at(v)
      expect(screen.getByText('Unit one')).toBeInTheDocument()
      expect(container.querySelector('[data-purchase-panel]')).toBeNull()
      expect(screen.queryByRole('button', { name: i18n.t('purchase.buyNow') })).toBeNull()
      expect(screen.queryByRole('button', { name: i18n.t('purchase.addToCart') })).toBeNull()
      cleanup()
    }
  })

  it('add to cart adds and stays; "in cart" goes to /cart without adding', async () => {
    state.course = detail({ has_access: false, is_enrolled: false })
    at()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('purchase.addToCart') }))
    await waitFor(() => expect(addToCart).toHaveBeenCalledWith(5))
    expect(screen.queryByText('at cart')).toBeNull()
    cleanup()
    addToCart.mockClear()
    state.course = detail({ has_access: false, is_enrolled: false, in_cart: true })
    at()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('purchase.inCart') }))
    await waitFor(() => expect(screen.getByText('at cart')).toBeInTheDocument())
    expect(addToCart).not.toHaveBeenCalled()
  })

  // a unit's subtitle counts its sub-units with the module page's words (module.subUnits, PR 148), Arabic plurals
  // included; it said "N lessons" (course.lessons) before
  it.each([
    ['ar', 1, 'وحدة فرعية واحدة'], ['ar', 2, 'وحدتان فرعيتان'], ['ar', 3, '3 وحدات فرعية'],
    ['ar', 11, '11 وحدة فرعية'], ['ar', 100, '100 وحدة فرعية'], ['en', 1, '1 sub-unit'], ['en', 2, '2 sub-units'],
  ] as const)('v2 unit row (%s): %i sub-units read "%s"', async (lang, n, text) => {
    const bare = { lecture_count: 0, assessment_count: 0 }
    state.modules = [mod(51, 'Unit one', { ...bare, children: Array.from({ length: n }, (_, i) => mod(600 + i, `Part ${i}`, bare)) })]
    await i18n.changeLanguage(lang)
    try {
      at()
      const row = screen.getByRole('link', { name: /Unit one/ })
      expect(within(row).getByText(text)).toBeInTheDocument()
      expect(within(row).queryByText(i18n.t('course.lessons', { count: n }))).toBeNull()
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('v2 unit row: videos, exercises and sub-units together, in that order', () => {
    state.modules = [mod(51, 'Unit one', { lecture_count: 2, assessment_count: 1, children: [mod(511, 'Part', { lecture_count: 1, assessment_count: 0 })] })]
    at()
    const row = screen.getByRole('link', { name: /Unit one/ })
    expect(within(row).getByText(
      [i18n.t('course.videos', { count: 3 }), i18n.t('course.exercises', { count: 1 }), '1 sub-unit'].join(' · '),
    )).toBeInTheDocument()
  })

  it('ui_v2 off renders the current course page', () => {
    const { container } = at('v1')
    expect(container.querySelector('[data-screen]')).toBeNull()
    expect(screen.getByText(i18n.t('course.unitsTitle'))).toBeInTheDocument()
  })
})

// ── same checks as the screens they replace (§4.6) ───────────────────────────────────────────────────────
describe('the new screens read the same feature and flag keys as the current ones', () => {
  const SRC = path.resolve(__dirname, '../../..')
  const CHECK = /\b(?:useFlag|useFeature|useFeatureState|isFeatureEnabled)\(\s*['"]([a-z_0-9]+)['"]|<(?:FeatureGate|FeatureRoute|FlagRoute)\s+(?:feature|flag)=["']([a-z_0-9]+)["']/g
  const keys = (files: string[]) => [...new Set(files.flatMap((f) =>
    [...readFileSync(path.join(SRC, f), 'utf8').matchAll(CHECK)].map((m) => m[1] ?? m[2])))].sort()

  it.each([
    ['home', ['pages/dashboard/Dashboard.tsx', 'components/dashboard/CourseCard.tsx'],
      ['pages/dashboard/v2/DashboardV2.tsx', 'pages/dashboard/v2/CourseCardV2.tsx', 'pages/dashboard/v2/shared.tsx']],
    ['courses', ['pages/dashboard/CoursesPage.tsx', 'components/dashboard/CourseCard.tsx'],
      ['pages/dashboard/v2/CoursesPageV2.tsx', 'pages/dashboard/v2/CourseCardV2.tsx', 'pages/dashboard/v2/shared.tsx']],
    ['course', ['pages/dashboard/CourseDetail.tsx', 'components/dashboard/PurchasePanel.tsx'],
      ['pages/dashboard/v2/CourseDetailV2.tsx', 'pages/dashboard/v2/PurchasePanelV2.tsx', 'pages/dashboard/v2/shared.tsx']],
  ])('%s', (_name, oldFiles, newFiles) => {
    expect(keys(newFiles)).toEqual(keys(oldFiles))
  })
})
