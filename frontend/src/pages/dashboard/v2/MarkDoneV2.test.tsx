/**
 * "خلّصت الدرس" (§24): the button's states (mark, done with undo, done by watching without undo, an error) and the
 * cache update after a click (the lecture's progress and the course tree change in place, the home overview is
 * refetched). A real store and the real base query; only fetch is replaced.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baseApi } from '@/services/baseApi'
import { coursesApi } from '@/services/coursesApi'
import { resultsApi } from '@/services/resultsApi'
import type { CourseTree, Lecture, LectureProgressState } from '@/types/api'

vi.mock('@/store', () => ({}))

import i18n from '@/i18n'
import { MarkDoneV2 } from './MarkDoneV2'

const progress = (extra: Partial<LectureProgressState> = {}): LectureProgressState => ({
  watched_seconds: 0, watched_pct: 0, last_position_seconds: 0, completed: false, completed_at: null,
  completed_by: null, can_unmark: false, ...extra,
})
const LECTURE: Lecture = {
  id: 7, title: 'Fixture lesson', description: '', thumbnail: null, video_url: '', video_file: null, duration: 18,
  duration_seconds: 1080, order: 1, video: { source: 'EXTERNAL', provider: 'OTHER', external_id: '', url: '' } as Lecture['video'],
  progress: progress(),
}
const TREE: CourseTree = { course_id: 1, has_access: true, items: [], opened_lecture_ids: [3, 7], completed_lecture_ids: [3] }

type Call = { method: string; url: string }
let calls: Call[] = []
let answer: { status: number; body: unknown } = { status: 200, body: {} }
let overviews = 0

function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const req = input instanceof Request ? input : new Request(input, init)
  const url = new URL(req.url).pathname
  calls.push({ method: req.method, url })
  const json = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
  if (url === '/api/courses/1/lectures/7/') return json(200, LECTURE)
  if (url === '/api/courses/1/tree/') return json(200, TREE)
  if (url === '/api/students/me/overview/') { overviews += 1; return json(200, { lessons_completed: overviews }) }
  if (url === '/api/courses/1/lectures/7/complete/') return json(answer.status, answer.body)
  return json(404, {})
}

const makeStore = () => configureStore({
  reducer: { [baseApi.reducerPath]: baseApi.reducer, auth: () => ({ token: 'fixture' }) },
  middleware: (gdm) => gdm().concat(baseApi.middleware),
})

/** The button as the lecture page shows it: from the cached lecture's progress (so the cache update is visible). */
function Harness() {
  const { data } = coursesApi.useGetLectureQuery({ courseId: 1, lectureId: 7 })
  return data?.progress ? <MarkDoneV2 courseId={1} lectureId={7} progress={data.progress} /> : null
}

async function setup(start: LectureProgressState = progress()) {
  LECTURE.progress = start
  const store = makeStore()
  const subs = [
    store.dispatch(coursesApi.endpoints.getCourseTree.initiate(1)),
    store.dispatch(resultsApi.endpoints.getMyOverview.initiate({ v: 2 })),
  ]
  render(<Provider store={store}><Harness /></Provider>)
  await screen.findByRole('button')
  await waitFor(() => expect(overviews).toBe(1))
  const tree = () => coursesApi.endpoints.getCourseTree.select(1)(store.getState()).data
  // the store is typed by baseApi; resultsApi adds its tag type at run time
  const overview = () => resultsApi.endpoints.getMyOverview.select({ v: 2 })(store.getState() as never)?.data
  return { store, tree, overview, unsubscribe: () => subs.forEach((s) => s.unsubscribe()) }
}

beforeEach(async () => {
  calls = []
  overviews = 0
  answer = { status: 200, body: {} }
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  await i18n.changeLanguage('ar')
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('mark lesson done (§24)', () => {
  it('not done: "خلّصت الدرس"; a click POSTs, shows "تم ✓" with undo and updates the tree and the overview', async () => {
    const { tree, overview, unsubscribe } = await setup()
    const button = screen.getByRole('button', { name: 'خلّصت الدرس' })
    expect(document.querySelector('[data-mark-done]')).toHaveAttribute('data-mark-done', 'todo')

    answer = { status: 200, body: progress({ completed: true, completed_at: '2026-12-08T06:00:00Z', completed_by: 'student', can_unmark: true }) }
    await act(async () => { fireEvent.click(button) })
    await screen.findByText('تم ✓')
    expect(calls).toContainEqual({ method: 'POST', url: '/api/courses/1/lectures/7/complete/' })
    expect(screen.getByText('علّمته إنه خلص')).toBeInTheDocument()
    const undo = screen.getByRole('button', { name: 'تراجع' })
    expect(undo).toBe(button) // the same element: keyboard focus stays on it
    expect(tree()?.completed_lecture_ids).toEqual([3, 7])
    await waitFor(() => expect(overview()?.lessons_completed).toBe(2)) // refetched

    answer = { status: 200, body: progress({ completed_by: null }) }
    await act(async () => { fireEvent.click(undo) })
    await screen.findByRole('button', { name: 'خلّصت الدرس' })
    expect(calls).toContainEqual({ method: 'DELETE', url: '/api/courses/1/lectures/7/complete/' })
    expect(tree()?.completed_lecture_ids).toEqual([3])
    expect(tree()?.opened_lecture_ids).toEqual([3, 7])
    await waitFor(() => expect(overview()?.lessons_completed).toBe(3))
    unsubscribe()
  })

  it('completed by watching: "تم ✓", no undo', async () => {
    LECTURE.progress = progress({ completed: true, completed_at: '2026-12-08T06:00:00Z', completed_by: 'watch', can_unmark: false })
    const store = makeStore()
    render(<Provider store={store}><Harness /></Provider>)
    await screen.findByText('تم ✓')
    expect(screen.getByText('اكتمل لما شفت الدرس')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    expect(document.querySelector('[data-mark-done]')).toHaveAttribute('data-mark-done', 'done')
  })

  it('an error keeps the state and says so; English labels', async () => {
    await i18n.changeLanguage('en')
    const { tree, unsubscribe } = await setup()
    answer = { status: 500, body: {} }
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mark as done' })) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save. Try again.')
    expect(screen.getByRole('button', { name: 'Mark as done' })).toBeInTheDocument()
    expect(tree()?.completed_lecture_ids).toEqual([3])
    unsubscribe()
  })

  it('a refused undo (409: watching completed it meanwhile) reloads the lecture and the tree: no stale undo', async () => {
    const { unsubscribe } = await setup(progress({ completed: true, completed_at: '2026-12-08T08:00:00Z', completed_by: 'student', can_unmark: true }))
    const lectureGets = () => calls.filter((c) => c.method === 'GET' && c.url === '/api/courses/1/lectures/7/').length
    const treeGets = () => calls.filter((c) => c.method === 'GET' && c.url === '/api/courses/1/tree/').length
    const [lecturesBefore, treesBefore] = [lectureGets(), treeGets()]
    // the server now has a watch completion, which cannot be undone
    LECTURE.progress = progress({ completed: true, completed_at: '2026-12-08T08:00:00Z', completed_by: 'watch', can_unmark: false })
    answer = { status: 409, body: { detail: 'completed by watching' } }
    const undo = () => document.querySelector('[data-mark-done-button="undo"]')
    expect(undo()).not.toBeNull()
    await act(async () => { fireEvent.click(undo()!) })
    await waitFor(() => expect(lectureGets()).toBe(lecturesBefore + 1))
    await waitFor(() => expect(treeGets()).toBe(treesBefore + 1))
    await waitFor(() => expect(undo()).toBeNull())   // completed by watching: no undo any more
    unsubscribe()
  })
})
