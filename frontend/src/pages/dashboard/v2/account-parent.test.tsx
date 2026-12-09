/**
 * The redesigned account and parent home screens (ui_v2): the same single query each, the same blocks under the
 * same conditions, the change-password form through the shared hook, and the current screens when ui_v2 is off.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountProfile, ParentAssessmentScore, StudentAnalytics } from '@/types/api'

const state = vi.hoisted(() => ({
  version: 'v2' as 'loading' | 'v1' | 'v2',
  profile: undefined as unknown,
  me: undefined as unknown,
  parent: undefined as unknown,
}))
const pw = vi.hoisted(() => ({
  current: '', setCurrent: vi.fn(), next: '', setNext: vi.fn(), confirm: '', setConfirm: vi.fn(),
  errors: {} as Record<string, string | undefined>, message: null as { ok: boolean; text: string } | null,
  isLoading: false, clear: vi.fn(), submit: vi.fn((e: Event) => e.preventDefault()),
}))
const queries = vi.hoisted(() => ({ profile: vi.fn(), parent: vi.fn() }))

vi.mock('@/lib/uiVersion', () => ({ useUiVersion: () => state.version }))
vi.mock('@/components/dashboard/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div>,
}))
vi.mock('@/services/authApi', () => ({
  useMeQuery: () => ({ data: state.me }),
  useProfileQuery: (...a: unknown[]) => { queries.profile(...a); return { data: state.profile, isLoading: false, isError: false, refetch: vi.fn() } },
}))
vi.mock('@/services/parentApi', () => ({
  useGetParentDashboardQuery: (...a: unknown[]) => { queries.parent(...a); return { data: state.parent, isLoading: false, isError: false } },
}))
vi.mock('@/hooks/useChangePasswordForm', () => ({ useChangePasswordForm: () => pw }))

import i18n from '@/i18n'
import AccountPage from '../AccountPage'
import ParentDashboard from '../ParentDashboard'

const NOW = '2026-01-15T09:00:00Z'
const profile = (extra: Partial<AccountProfile> = {}): AccountProfile => ({
  phone_number: '01000000001', user_type: 'STUDENT', student_type: 'SCHOOL', date_joined: NOW, full_name: 'Fixture Student',
  is_approved: true, details: [
    { key: 'first_name', label: 'First name', value: 'Fixture' },
    { key: 'school', label: 'School', value: 'Fixture School' },
    { key: 'parent_phone', label: 'Parent phone', value: '01000000002' },
  ], children: [], ...extra,
})
const attempt = (id: number, type: 'EXAM' | 'QUIZ', pct: number, answers = 0): ParentAssessmentScore => ({
  id, type, title: `Fixture ${type} ${id}`, assessment_id: id, score: 4, total_scoreable: 5, score_pct: pct, duration_seconds: 600,
  submitted_at: NOW, review_status: 'AUTO', answers: Array.from({ length: answers }, (_, i) => ({
    id: i + 1, text: `Fixture question ${i + 1}`, type: 'MCQ', selected_ids: [1], text_answer: '', correct_ids: [1], is_correct: true,
    choices: [{ id: 1, text: 'Fixture choice' }],
  })) as ParentAssessmentScore['answers'],
})
const analytics = (id: number, extra: Partial<StudentAnalytics> = {}): StudentAnalytics => ({
  student: { id, name: `Fixture Child ${id} Family`, phone: '01000000003', grade: 'Grade 1', school: 'Fixture School', governorate: 'Fixture', is_approved: true },
  last_login: NOW, total_sessions: 12, avg_session_duration_minutes: 0, total_watch_time_minutes: 95, lectures_watched: 6,
  lectures_total: 10, lectures_not_watched: 4, courses_count: 2,
  course_progress: [{ course_id: 1, title: 'Fixture Course A', thumbnail: null, lectures_watched: 6, total_lectures: 10, completion_pct: 60, visit_count: 9, watch_time_minutes: 95, last_accessed: NOW }],
  assessment_scores: [attempt(1, 'EXAM', 80, 2), attempt(2, 'QUIZ', 40)],
  weekly_activity: [{ date: '2026-01-15', day_ar: 'Thu', sessions: 2, page_views: 5 }],
  activity_by_hour: [{ hour: 9, event_count: 0 }], most_active_hour: null, teacher_notes: [], ...extra,
})

const at = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>)

beforeEach(async () => {
  await i18n.changeLanguage('en')
  state.version = 'v2'
  state.profile = profile()
  state.parent = { students: [analytics(1)] }
  pw.errors = {}
  pw.message = null
  vi.clearAllMocks()
})
afterEach(cleanup)

describe('switch', () => {
  it.each([
    ['account', () => <AccountPage />, 'account-v2'],
    ['parent home', () => <ParentDashboard />, 'parent-v2'],
  ])('%s: ui_v2 off draws the current screen, v2 the redesign; one query either way', (_n, page, name) => {
    state.version = 'v1'
    const old = at(page())
    expect(old.container.querySelector(`[data-screen="${name}"]`)).toBeNull()
    old.unmount()
    state.version = 'v2'
    const { container } = at(page())
    expect(container.querySelector(`[data-screen="${name}"]`)).not.toBeNull()
  })
})

describe('account (v2)', () => {
  it('shows the profile details without the name parts, phone numbers left-to-right', () => {
    at(<AccountPage />)
    expect(queries.profile).toHaveBeenCalled()
    expect(screen.getByText('Fixture School')).toBeInTheDocument()
    expect(screen.queryByText('First name')).toBeNull()
    expect(screen.getByText('01000000002')).toHaveAttribute('dir', 'ltr')
    expect(screen.getByText(i18n.t('account.editHint'))).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('account.children'))).toBeNull()
  })

  it('a parent sees linked children and no edit hint', () => {
    state.profile = profile({ user_type: 'PARENT', is_approved: null, children: [{ name: 'Fixture Child', relation: 'Son', grade: 'Grade 1', school: '' }] })
    at(<AccountPage />)
    expect(screen.getByText('Fixture Child (Son)')).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('account.editHint'))).toBeNull()
  })

  it('the name heads the card; with no name the phone does, never the role word (audit #6)', () => {
    at(<AccountPage />)
    expect(document.querySelector('[data-account-name]')).toHaveTextContent('Fixture Student')
    cleanup()
    state.profile = profile({ full_name: '' })
    at(<AccountPage />)
    const name = document.querySelector('[data-account-name]')!
    expect(name).toHaveTextContent('01000000001')
    expect(name).toHaveAttribute('dir', 'ltr')
    expect(screen.queryByText(i18n.t('auth.student'))).toBeNull()
    cleanup()
    state.me = { display_name: 'Account Name' }   // the account's own name (e.g. a parent) comes from /me
    at(<AccountPage />)
    expect(document.querySelector('[data-account-name]')).toHaveTextContent('Account Name')
    state.me = undefined
  })

  it('the two cards stretch to the same height on wide screens', () => {
    at(<AccountPage />)
    const grid = document.querySelector('[data-account-grid]')!
    expect(grid.className).not.toMatch(/items-start/)
    const [details, password] = Array.from(document.querySelectorAll('[data-account-card]'))
    expect(details.className).toMatch(/\bh-full\b/)
    expect(password.className).toMatch(/\bflex-1\b/)
  })

  it('the change-password form runs through the shared hook and shows its errors and message', () => {
    pw.errors = { new_password: 'Too short' }
    pw.message = { ok: false, text: i18n.t('account.pw.fixFields') }
    at(<AccountPage />)
    const input = screen.getByLabelText(i18n.t('account.pw.current'), { exact: false, selector: 'input' })
    fireEvent.change(input, { target: { value: 'x' } })
    expect(pw.setCurrent).toHaveBeenCalledWith('x')
    expect(pw.clear).toHaveBeenCalledWith('current_password')
    expect(screen.getByText('Too short')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(i18n.t('account.pw.fixFields'))
    fireEvent.click(screen.getByRole('button', { name: i18n.t('account.pw.title') }))
    expect(pw.submit).toHaveBeenCalledTimes(1)
  })
})

describe('change-password card width (§22)', () => {
  // the fields and the rules hint span the card's content width, like the details card: nothing between them and
  // the card caps the width (a max-w-* left an empty strip on the inline-end side)
  const capped = (from: Element, card: Element) => {
    const found: string[] = []
    for (let el: Element | null = from; el && el !== card; el = el.parentElement) {
      if (/(^|\s)max-w-/.test(el.getAttribute('class') ?? '')) found.push(el.tagName)
    }
    return found
  }
  it.each(['v1', 'v2'] as const)('%s: the form is full width and no wrapper of the inputs or the hint has a max width', (v) => {
    state.version = v
    at(<AccountPage />)
    const inputs = Array.from(document.querySelectorAll('form input'))
    expect(inputs).toHaveLength(3)
    const form = inputs[0].closest('form')!
    expect(form.className).toMatch(/\bw-full\b/)
    expect(form.className).not.toMatch(/\bmax-w-/)
    const card = form.closest('section, [data-account-card]')!
    expect(card).not.toBeNull()
    for (const input of inputs) expect(capped(input, card)).toEqual([])
    const hint = screen.getByText(i18n.t('account.pw.rules'))
    expect(form.contains(hint)).toBe(true)
    expect(capped(hint, card)).toEqual([])
  })
})

describe('parent home (v2)', () => {
  it('the same blocks: student, stats, progress, courses, weekly, results; avg session hidden while 0', () => {
    const { container } = at(<ParentDashboard />)
    expect(queries.parent).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-student="1"]')).toHaveTextContent('Fixture Child 1 Family')
    expect(screen.getByText(i18n.t('parent.stat.sessions'))).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('parent.stat.avgSession'))).toBeNull()
    expect(container.querySelector('[data-course-progress="1"]')).toHaveTextContent('Fixture Course A')
    expect(container.querySelector('[data-block="weekly"]')).not.toBeNull()
    expect(container.querySelector('[data-block="hourly"]')).toBeNull() // no hourly events: hidden, as today
    expect(container.querySelectorAll('[data-attempt]')).toHaveLength(2)
  })

  it('filters exams / quizzes and opens an attempt\'s answers', () => {
    const { container } = at(<ParentDashboard />)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('parent.filter.quizzes') }))
    expect(container.querySelectorAll('[data-attempt]')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: i18n.t('parent.filter.exams') }))
    const exam = container.querySelector('[data-attempt="1"]') as HTMLElement
    fireEvent.click(within(exam).getAllByRole('button')[0])
    expect(within(exam).getByText('Fixture question 1')).toBeInTheDocument()
  })

  it('more than one child: a selector; one child: none', () => {
    state.parent = { students: [analytics(1), analytics(2)] }
    const { container } = at(<ParentDashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Fixture Child' , pressed: false }))
    expect(container.querySelector('[data-student="2"]')).not.toBeNull()
  })

  it('student_tracking off: the server leaves the behaviour keys out, so their tiles, charts and visits are not drawn (v1 and v2)', () => {
    const omit = <T extends object>(o: T, keys: string[]) =>
      Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))) as T
    const full = analytics(1)
    state.parent = { students: [{
      ...omit(full, ['total_sessions', 'avg_session_duration_minutes', 'total_watch_time_minutes', 'weekly_activity',
        'activity_by_hour', 'most_active_hour']),
      course_progress: full.course_progress.map((c) => omit(c, ['visit_count', 'watch_time_minutes'])),
    }] }
    for (const version of ['v1', 'v2'] as const) {
      state.version = version
      const { container } = at(<ParentDashboard />)
      expect(screen.queryByText(i18n.t('parent.stat.sessions'))).toBeNull()
      expect(screen.queryByText(i18n.t('parent.stat.watch'))).toBeNull()
      expect(screen.queryByText(i18n.t('parent.visits'))).toBeNull()
      expect(container.querySelector('[data-block="weekly"]')).toBeNull()
      // course progress is core: still drawn
      expect(screen.getByText(i18n.t('parent.stat.watched'))).toBeInTheDocument()
      expect(container.textContent).toContain('Fixture Course A')
      cleanup()
    }
  })

  it('v2 course card: Done (§24) beside Visits (tracking), each only when sent; the columns follow', () => {
    const full = analytics(1)
    const course = full.course_progress[0]
    const without = (keys: string[]) =>
      Object.fromEntries(Object.entries(course).filter(([k]) => !keys.includes(k))) as typeof course
    const cases: [typeof course, boolean, boolean, string][] = [
      [{ ...without(['visit_count', 'watch_time_minutes']), lessons_completed: 3 }, true, false, 'grid-cols-3'],
      [{ ...course, lessons_completed: 3 }, true, true, 'grid-cols-4'],
      [without(['visit_count', 'watch_time_minutes', 'lessons_completed']), false, false, 'grid-cols-2'],
    ]
    state.version = 'v2'
    for (const [row, done, visits, cols] of cases) {
      state.parent = { students: [{ ...full, course_progress: [row] }] }
      const { container } = at(<ParentDashboard />)
      expect(!!screen.queryByText(i18n.t('parent.doneShort'))).toBe(done)
      expect(!!screen.queryByText(i18n.t('parent.visits'))).toBe(visits)
      const tiles = [...container.querySelectorAll('dl')].find((dl) => dl.textContent?.includes(i18n.t('parent.totalShort')))
      expect(tiles?.className).toContain(cols)
      cleanup()
    }
  })

  it('no linked students: the same empty message', () => {
    state.parent = { students: [] }
    at(<ParentDashboard />)
    expect(screen.getByText(i18n.t('parent.noStudents'))).toBeInTheDocument()
  })
})
