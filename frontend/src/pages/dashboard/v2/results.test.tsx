/**
 * The redesigned results page (ui_v2): the same queries with the same arguments as the current page, one
 * attempt's detail only once it is opened, the interactive part only behind the same feature, the same
 * pagination, and the current page when ui_v2 is off.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FamilyAttempt, FamilyAttemptDetail } from '@/types/api'

const state = vi.hoisted(() => ({
  interactive: true,
  exams: 'on' as 'on' | 'off' | 'loading',
  pages: {} as Record<number, unknown>,
  detail: undefined as unknown,
  notes: undefined as unknown,
  inter: undefined as unknown,
}))
const calls = vi.hoisted(() => ({ results: vi.fn(), result: vi.fn(), notes: vi.fn(), inter: vi.fn(), feature: vi.fn(), skip: vi.fn() }))

vi.mock('@/lib/features', () => ({
  useFeature: (key: string) => { calls.feature(key); return key === 'interactive_questions' ? state.interactive : false },
  useFeatureState: (key: string) => (key === 'exams' ? state.exams : 'off'),
}))
vi.mock('@/components/dashboard/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div>,
}))
vi.mock('@/services/resultsApi', () => ({
  useGetMyResultsQuery: (arg: { page: number }, opts?: { skip?: boolean }) => {
    calls.results(arg); calls.skip(!!opts?.skip)
    return opts?.skip ? { data: undefined, isLoading: false, isError: false } : { data: state.pages[arg.page], isLoading: false, isError: false }
  },
  useGetMyResultQuery: (id: number) => { calls.result(id); return { data: state.detail, isLoading: false, isError: false } },
  useGetMyNotesQuery: (arg: unknown) => { calls.notes(arg); return { data: state.notes } },
}))
vi.mock('@/services/interactiveApi', () => ({
  useGetMyInteractiveResultsQuery: (...a: unknown[]) => { calls.inter(...a); return { data: state.inter, isLoading: false, isError: false } },
}))

import i18n from '@/i18n'
import { UiVersionContext, type UiVersion } from '@/lib/uiVersion'
import ResultsPage from '../ResultsPage'
import { ReviewChip } from './shared'

const NOW = '2026-01-15T09:00:00Z'
const attempt = (id: number, title: string, pct: number, extra: Partial<FamilyAttempt> = {}): FamilyAttempt => ({
  id, assessment_id: id, title, type: 'QUIZ', course_id: 1, course_title: 'Course A', submitted_at: NOW,
  duration_seconds: 600, grade_pct: pct, auto_pct: pct, marks_awarded: '8', total_marks: '10', review_status: 'AUTO',
  pending_count: 0, teacher_feedback: '', reviewed_at: null, reviewed_by: null, answers_hidden: false, ...extra,
})
const OVERVIEW = {
  total_attempts: 3, avg_pct: 71.4, best_pct: 90, pending_reviews: 1, graded_by_teacher: 1, trend: [],
  strengths: [{ topic: 'Tenses', questions: 4, correct: 4, pct: 100 }],
  weaknesses: [{ topic: 'Articles', questions: 4, correct: 1, pct: 25 }], mistakes: [],
}
const page = (n: number, results: FamilyAttempt[], total = 2, overview: unknown = OVERVIEW) =>
  ({ count: results.length, next: null, previous: null, results, total_pages: total, ...(n === 1 ? { overview } : {}) })
const DETAIL: FamilyAttemptDetail = {
  ...attempt(11, 'Quiz eleven', 80), teacher_feedback: 'Fixture feedback', reviewed_by: 'Teacher T',
  summary: { marks_awarded: '8', total_marks: '10', pending_count: 0, pct: 80 },
  records: [
    { id: 1, text: 'Pick one', type: 'MCQ', marks: '1', marks_awarded: '1', selected_ids: [1], text_answer: '', correct_ids: [1],
      is_correct: true, choices: [{ id: 1, text: 'right' }, { id: 2, text: 'other' }] },
    { id: 2, text: 'Write it', type: 'SHORT_ANSWER', marks: '2', selected_ids: [], text_answer: 'my words', correct_ids: [],
      is_correct: null, choices: [], needs_review: true, feedback: 'Fixture comment' },
  ],
} as FamilyAttemptDetail

function renderResults(version: UiVersion = 'v2') {
  return render(
    <UiVersionContext.Provider value={version}>
      <MemoryRouter initialEntries={['/results']}><ResultsPage /></MemoryRouter>
    </UiVersionContext.Provider>,
  )
}
/** Every query a render made, with its argument, in a stable order. */
const madeCalls = () => ({
  results: calls.results.mock.calls.map((c) => JSON.stringify(c[0])).sort().filter((v, i, a) => a.indexOf(v) === i),
  result: calls.result.mock.calls.map((c) => c[0]),
  notes: calls.notes.mock.calls.map((c) => JSON.stringify(c[0])).filter((v, i, a) => a.indexOf(v) === i),
  inter: calls.inter.mock.calls.length > 0,
  features: [...new Set(calls.feature.mock.calls.map((c) => c[0]))].sort(),
})

beforeEach(() => {
  state.interactive = true
  state.exams = 'on'
  state.pages = {
    1: page(1, [attempt(11, 'Quiz eleven', 80, { teacher_feedback: 'Well done' }), attempt(12, 'Exam twelve', 40, { type: 'EXAM', review_status: 'PENDING', pending_count: 1 })]),
    2: page(2, [attempt(13, 'Quiz thirteen', 65)]),
  }
  state.detail = DETAIL
  state.notes = { count: 1, next: null, previous: null, results: [
    { id: 1, body: 'Fixture note body', created_at: NOW, category_name_ar: null, category_name_en: 'Homework', author_name: 'Teacher T' },
  ] }
  state.inter = { summary: { checkpoints: 2, completed: 1, first_try_correct: 1, attempts: 2, pending_review: 0 }, lectures: [
    { lecture_id: 5, lecture_title: 'Lecture five', course_id: 1, course_title: 'Course A', items: [
      { checkpoint_id: 1, at_seconds: 75, on_wrong: 'retry', question_text: 'In-video one', question_type: 'MCQ', completed: true,
        first_try_correct: true, pending_review: false, attempts: [{ attempt_number: 1, is_correct: true, created_at: NOW }] },
    ] },
  ] }
  Object.values(calls).forEach((c) => c.mockClear())
})
afterEach(cleanup)

describe('results (/results)', () => {
  it('v2 shows the overview tiles, topics, attempts, interactive results and notes from the current calls', () => {
    const { container } = renderResults()
    expect(container.querySelector('[data-screen="results-v2"]')).not.toBeNull()
    expect(screen.getByText('71%')).toBeInTheDocument()
    expect(screen.getByText('90%')).toBeInTheDocument()
    expect(screen.getByText(i18n.t('results.examsTaken'))).toBeInTheDocument()
    expect(screen.getByText('Tenses')).toBeInTheDocument()
    expect(screen.getByText('Articles')).toBeInTheDocument()
    expect(screen.getByText('Quiz eleven')).toBeInTheDocument()
    expect(screen.getByText('Exam twelve')).toBeInTheDocument()
    expect(screen.getByText(i18n.t('results.waitingForTeacher', { count: 1 }))).toBeInTheDocument()
    expect(screen.getByText('In-video one')).toBeInTheDocument()
    expect(screen.getByText('Fixture note body')).toBeInTheDocument()
    // no detail call until an attempt is opened
    expect(calls.result).not.toHaveBeenCalled()
  })

  it('makes exactly the same calls, with the same arguments, as the current page', () => {
    renderResults('v1')
    const v1 = madeCalls()
    cleanup(); Object.values(calls).forEach((c) => c.mockClear())
    renderResults('v2')
    const v2 = madeCalls()
    expect(v2).toEqual(v1)
    expect(v2.results).toEqual(['{"page":1}'])
    expect(v2.notes).toEqual(['{"page":1}'])
    expect(v2.features).toEqual(['interactive_questions'])
  })

  it('opening an attempt loads that attempt only, with the teacher feedback and every answer', () => {
    renderResults()
    const toggle = screen.getByRole('button', { name: /Quiz eleven/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(new Set(calls.result.mock.calls.map((c) => c[0]))).toEqual(new Set([11]))
    expect(screen.getByText('Fixture feedback')).toBeInTheDocument()
    expect(screen.getByText('Pick one')).toBeInTheDocument()
    expect(screen.getByText('my words')).toBeInTheDocument()
    expect(screen.getByText('Fixture comment')).toBeInTheDocument()
    expect(screen.getByText(i18n.t('results.notGradedYet'))).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(screen.queryByText('Pick one')).toBeNull()
  })

  it('pages through the results with the same page argument', () => {
    renderResults()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('results.next') }))
    expect(calls.results).toHaveBeenCalledWith({ page: 2 })
    expect(screen.getByText('Quiz thirteen')).toBeInTheDocument()
    expect(screen.getByText(i18n.t('results.pageOf', { page: 2, total: 2 }))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: i18n.t('results.next') })).toBeDisabled()
  })

  it('without the interactive_questions feature: no interactive part and no interactive call (as today)', () => {
    state.interactive = false
    renderResults()
    expect(screen.queryByText(i18n.t('interactive.resultsTitle'))).toBeNull()
    expect(calls.inter).not.toHaveBeenCalled()
  })

  it('exams OFF (flags PR 5): no exam part and no exam call, interactive results and teacher notes stay', () => {
    for (const v of ['v1', 'v2'] as const) {
      state.exams = 'off'
      calls.skip.mockClear()
      renderResults(v)
      expect(screen.queryByText(i18n.t('results.examsTaken'))).toBeNull()
      expect(screen.queryByText(i18n.t('results.allResults'))).toBeNull()
      expect(screen.queryByText('Quiz eleven')).toBeNull()
      expect(screen.getByText(i18n.t('results.teacherNotes'))).toBeInTheDocument()
      expect(screen.getByText(i18n.t('interactive.resultsTitle'))).toBeInTheDocument()
      expect(calls.skip.mock.calls.every(([skip]) => skip === true)).toBe(true)
      cleanup()
    }
  })

  it('a missing average or best grade hides its tile instead of showing a placeholder', () => {
    state.pages[1] = page(1, [], 1, { ...OVERVIEW, avg_pct: null, best_pct: null, strengths: [], weaknesses: [] })
    renderResults()
    expect(screen.queryByText(i18n.t('results.average'))).toBeNull()
    expect(screen.queryByText(i18n.t('results.best'))).toBeNull()
    expect(screen.getByText(i18n.t('results.examsTaken'))).toBeInTheDocument()
    expect(screen.getByText(i18n.t('results.noResults'))).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('results.yourTopics'))).toBeNull()
    expect(screen.queryByRole('button', { name: i18n.t('results.next') })).toBeNull()
  })

  it('ui_v2 off renders the current page', () => {
    const { container } = renderResults('v1')
    expect(container.querySelector('[data-screen]')).toBeNull()
    const v1 = within(container)
    expect(v1.getByText('Quiz eleven')).toBeInTheDocument()
    expect(v1.getByText(i18n.t('results.subtitle'))).toBeInTheDocument()
  })
})

describe('a Speaking answer the AI marked (QA B2)', () => {
  const RECORDS = DETAIL.records
  afterEach(() => { DETAIL.records = RECORDS })
  const speaking = { id: 3, text: 'Read aloud', type: 'SPEAKING', marks: '10', marks_awarded: '7.7', selected_ids: [], text_answer: '',
    correct_ids: [], is_correct: null, choices: [], feedback: '', speaking: { recording_id: 5, evaluation: 'AI words' } } as unknown as FamilyAttemptDetail['records'][number]

  it.each(['v2', 'loading'] as UiVersion[])('%s: the evaluation is labelled as the AI\'s, not as the teacher\'s comment', (version) => {
    DETAIL.records = [speaking]
    renderResults(version)
    fireEvent.click(screen.getByRole('button', { name: /Quiz eleven/ }))
    expect(screen.getByText('AI words')).toBeInTheDocument()
    expect(screen.getByText(i18n.t('results.aiEvaluation'))).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('results.teacherComment'))).toBeNull()
  })
  it.each(['v2', 'loading'] as UiVersion[])('%s: the whole feedback: scores, what was heard with the wrong words red and explained, the comment', (version) => {
    DETAIL.records = [{ ...speaking, speaking: { ...speaking.speaking, transcript: 'I like the tea', reference_text: 'I like tea', points: { accuracy: '3.00', fluency: '1.50' },
      max_points: { accuracy: 4, fluency: 3 }, word_errors: [{ word: 'tea', type: 'mispronunciation', index: 2, explanation: 'شرح الكلمة' }] } }]
    renderResults(version)
    fireEvent.click(screen.getByRole('button', { name: /Quiz eleven/ }))
    const box = document.querySelector<HTMLElement>('[data-speaking-feedback]')!
    expect(box).toHaveTextContent('3/4')
    expect(box).toHaveTextContent('1.5/3')
    expect([...box.querySelectorAll('[data-wrong-word]')].map((w) => w.textContent)).toEqual(['tea'])
    expect(box).not.toHaveTextContent('شرح الكلمة')
    fireEvent.click(within(box).getByRole('button', { name: 'tea' }))
    expect(box).toHaveTextContent('tea: شرح الكلمة')
    expect(box).toHaveTextContent('AI words')
  })
  it('the chip says auto-graded, and graded by teacher only when a person did it', () => {
    const { rerender } = render(<ReviewChip status="REVIEWED" byAi />)
    expect(screen.getByText(i18n.t('results.autoGraded'))).toBeInTheDocument()
    rerender(<ReviewChip status="REVIEWED" />)
    expect(screen.getByText(i18n.t('results.gradedByTeacher'))).toBeInTheDocument()
  })
})
