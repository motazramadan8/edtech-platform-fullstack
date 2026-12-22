/**
 * The redesigned unit page (/courses/:courseId/modules/:moduleId, ui_v2): the unit's items in order with the same
 * links as the current page, done marks from the course tree (§24), nothing the server leaves out (hidden items,
 * §18), the locked and not-found states, and the current page unchanged when ui_v2 is off.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CourseModule, CourseTree, TreeNode } from '@/types/api'

const state = vi.hoisted(() => ({
  course: undefined as unknown,
  module: undefined as unknown,
  moduleError: undefined as unknown,
  tree: undefined as unknown,
}))
const queries = vi.hoisted(() => ({ course: vi.fn(), module: vi.fn(), tree: vi.fn() }))

vi.mock('@/components/dashboard/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div>,
}))
vi.mock('@/services/coursesApi', () => ({
  useGetCourseQuery: (...a: unknown[]) => { queries.course(...a); return { data: state.course } },
  useGetCourseModuleQuery: (...a: unknown[]) => {
    queries.module(...a)
    return state.moduleError
      ? { data: undefined, isLoading: false, isError: true, error: state.moduleError }
      : { data: state.module, isLoading: false, isError: false, error: undefined }
  },
  useGetCourseTreeQuery: (...a: unknown[]) => {
    queries.tree(...a)
    const skip = (a[1] as { skip?: boolean } | undefined)?.skip
    return { data: skip ? undefined : state.tree }
  },
}))

import i18n from '@/i18n'
import { UiVersionContext, type UiVersion } from '@/lib/uiVersion'
import ModuleDetail from '../ModuleDetail'

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────────────────
const leaf = (placement_id: number, kind: TreeNode['kind'], item: TreeNode['item']): TreeNode => ({
  placement_id, kind, order: placement_id, item, children: [],
})
const lec = (pid: number, id: number, title: string, duration_seconds = 600) =>
  leaf(pid, 'lecture', { id, title, duration_seconds, duration: Math.round(duration_seconds / 60) })

/** Unit 51 as the server sends it to a student: the hidden lecture 74 and hidden sub-unit 99 are not in it. */
const unitAnswer = (extra: Partial<CourseModule> = {}): CourseModule => ({
  id: 51, title: 'Unit one', description: 'Unit one description', image: null, order: 1,
  lecture_count: 2, document_count: 1, assessment_count: 1,
  lectures: [], documents: [], assessments: [], children: [],
  items: [
    lec(1, 71, 'Lesson A', 65),
    lec(2, 72, 'Lesson B'),
    leaf(3, 'document', { id: 81, title: 'Worksheet', file: '/media/w.pdf' }),
    leaf(4, 'document', { id: 82, title: 'Missing file', file: null }),
    leaf(5, 'assessment', { id: 91, title: 'Unit quiz', assessment_type: 'QUIZ', time_limit: 20, question_count: 8 }),
    { ...leaf(6, 'module', { id: 511, title: 'Practice group' }), children: [lec(61, 73, 'Lesson C')] },
  ],
  ...extra,
})
const TREE: CourseTree = {
  course_id: 5, has_access: true, opened_lecture_ids: [71, 72, 73], completed_lecture_ids: [71, 73],
  items: [{ ...leaf(1, 'module', { id: 51, title: 'Unit one' }), children: unitAnswer().items }],
}

function at(version: UiVersion = 'v2') {
  return render(
    <UiVersionContext.Provider value={version}>
      <MemoryRouter initialEntries={['/courses/5/modules/51']}>
        <Routes><Route path="/courses/:courseId/modules/:moduleId" element={<ModuleDetail />} /></Routes>
      </MemoryRouter>
    </UiVersionContext.Provider>,
  )
}
const hrefs = (root: HTMLElement = document.body) => within(root).queryAllByRole('link').map((a) => a.getAttribute('href'))

beforeEach(async () => {
  await i18n.changeLanguage('en')
  state.course = { id: 5, title: 'Course E', has_access: true, is_free: false }
  state.module = unitAnswer()
  state.moduleError = undefined
  state.tree = TREE
  Object.values(queries).forEach((q) => q.mockClear())
})
afterEach(cleanup)

describe('unit page v2 (/courses/:courseId/modules/:moduleId)', () => {
  it('lists the unit items in order, with the current page links, under the v2 screen', () => {
    const { container } = at()
    expect(container.querySelector('[data-screen="module-v2"]')).not.toBeNull()
    expect(queries.course).toHaveBeenCalledWith(5)
    expect(queries.module).toHaveBeenCalledWith({ courseId: 5, moduleId: 51 })
    expect(queries.tree).toHaveBeenLastCalledWith(5, { skip: false })
    expect(screen.getByRole('heading', { level: 1, name: 'Unit one' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Practice group' })).toBeInTheDocument()
    expect(hrefs()).toEqual([
      '/courses/5', // back
      '/courses', '/courses/5', // breadcrumb
      '/courses/5/lectures/71', '/courses/5/lectures/72', '/courses/5/documents/81', '/courses/5/documents/82',
      '/courses/5/assessments/91', '/courses/5/lectures/73',
    ])
    expect(screen.getByText('1:05')).toBeInTheDocument() // length as the player shows it
    expect(screen.getByText(i18n.t('module.unavailable'))).toBeInTheDocument()
    expect(screen.getByText(/Quiz · 20 min · 8 questions/)).toBeInTheDocument()
  })

  it('done marks come from completed_lecture_ids: rows, the unit progress and the sub-unit count', () => {
    const { container } = at()
    const state = (id: number) => container.querySelector(`a[href="/courses/5/lectures/${id}"]`)?.closest('[data-item]')?.getAttribute('data-state')
    expect(state(71)).toBe('done')
    expect(state(72)).toBe('todo') // opened is not done
    expect(state(73)).toBe('done')
    const progress = container.querySelector('[data-module-progress]')!
    expect(within(progress as HTMLElement).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2')
    expect(within(progress as HTMLElement).getByRole('progressbar')).toHaveAttribute('aria-valuemax', '3')
    expect(within(container.querySelector('[data-sub-unit]') as HTMLElement).getByText('1 of 1 done')).toBeInTheDocument()
    // the header chip counts sub-units and says so (it said "1 lesson" next to the video count before)
    expect(screen.getByText('1 sub-unit')).toBeInTheDocument()
  })

  it('a finished quiz / exam is done in the unit list, like a finished lesson (completed_assessment_ids)', () => {
    state.tree = { ...TREE, completed_assessment_ids: [91] }
    const { container } = at()
    const assessment = container.querySelector('[data-item="assessment"]')!
    expect(assessment.getAttribute('data-state')).toBe('done')
    state.tree = TREE   // no attempt: not done
    cleanup()
    expect(at().container.querySelector('[data-item="assessment"]')!.getAttribute('data-state')).toBe('todo')
  })

  it('an older API without completed_lecture_ids: no done marks and no progress, nothing made up', () => {
    state.tree = { ...TREE, completed_lecture_ids: undefined }
    const { container } = at()
    expect(container.querySelectorAll('[data-state="done"]')).toHaveLength(0)
    expect(container.querySelector('[data-module-progress]')).toBeNull()
  })

  it('hidden items (§18) are absent: only what the server answers is drawn, never from the course tree', () => {
    // the tree still names a hidden lecture (it never does for a student; this proves the page does not read it)
    state.tree = { ...TREE, items: [{ ...TREE.items[0], children: [...TREE.items[0].children, lec(9, 74, 'Hidden lesson')] }] }
    const { container } = at()
    expect(screen.queryByText('Hidden lesson')).toBeNull()
    expect(hrefs()).not.toContain('/courses/5/lectures/74')
    expect(container.querySelectorAll('[data-item="lecture"]')).toHaveLength(3)
  })

  it('a hidden unit answers 404: the not-found state with the way back, no tree call', () => {
    state.moduleError = { status: 404 }
    const { container } = at()
    expect(screen.getAllByText(i18n.t('module.notFound')).length).toBeGreaterThan(0)
    expect(queries.tree).toHaveBeenLastCalledWith(5, { skip: true })
    expect(container.querySelectorAll('[data-item]')).toHaveLength(0)
    expect(hrefs()).toContain('/courses/5')
  })

  it('unlicensed (403): the locked state sends to the course page to buy, as the current page; no tree call', () => {
    state.moduleError = { status: 403 }
    const { container } = at()
    expect(container.querySelector('[data-module-locked]')).not.toBeNull()
    expect(screen.getByText(i18n.t('module.lockedBody'))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: i18n.t('module.goToPurchase') })).toHaveAttribute('href', '/courses/5')
    expect(queries.tree).toHaveBeenLastCalledWith(5, { skip: true })
    expect(container.querySelectorAll('[data-item]')).toHaveLength(0)
  })

  it('an empty unit shows the empty state', () => {
    state.module = unitAnswer({ items: [] })
    at()
    expect(screen.getByText(i18n.t('module.empty'))).toBeInTheDocument()
  })

  it('Arabic: RTL text and Arabic labels', async () => {
    await i18n.changeLanguage('ar')
    at()
    expect(screen.getByRole('heading', { level: 2, name: i18n.t('module.lessons') })).toBeInTheDocument()
    expect(screen.getByText(i18n.t('module.unavailable'))).toBeInTheDocument()
    expect(i18n.t('module.unavailable')).not.toBe('Unavailable')
    await i18n.changeLanguage('en')
  })
})

describe('unit page with ui_v2 off', () => {
  it('renders the current page (no v2 screen), from the legacy lists, with the same links', () => {
    state.module = unitAnswer({
      lectures: [{ id: 71, title: 'Lesson A', description: '', duration: 1 } as CourseModule['lectures'][number]],
    })
    const { container } = at('v1')
    expect(container.querySelector('[data-screen]')).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Unit one' })).toBeInTheDocument()
    expect(hrefs()).toContain('/courses/5/lectures/71')
    expect(queries.tree).not.toHaveBeenCalled()
  })

  it('the current locked state is unchanged', () => {
    state.moduleError = { status: 403 }
    at('v1')
    expect(screen.getByText(i18n.t('module.lockedTitle'))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: i18n.t('module.goToPurchase') })).toHaveAttribute('href', '/courses/5')
  })
})

describe('the v2 unit page reads the same feature and flag keys as the current one', () => {
  const SRC = path.resolve(__dirname, '../../..')
  const CHECK = /\b(?:useFlag|useFeature|useFeatureState|isFeatureEnabled)\(\s*['"]([a-z_0-9]+)['"]|<(?:FeatureGate|FeatureRoute|FlagRoute)\s+(?:feature|flag)=["']([a-z_0-9]+)["']/g
  const keys = (f: string) => [...new Set([...readFileSync(path.join(SRC, f), 'utf8').matchAll(CHECK)].map((m) => m[1] ?? m[2]))].sort()
  it('module', () => {
    expect(keys('pages/dashboard/v2/ModuleDetailV2.tsx')).toEqual(keys('pages/dashboard/ModuleDetail.tsx'))
  })
})
