/**
 * The Speaking answer of the redesigned exam and the My usage page (AI Speaking Reviewer): feature off = nothing and
 * no request; the recorder states; upload, pending polling and the result; minutes used up; the 404 of a hidden
 * usage page. A real store and base query; fetch, the feature list and the recorder hook are replaced.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { configureStore } from '@reduxjs/toolkit'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baseApi } from '@/services/baseApi'
import type { Question } from '@/types/api'

vi.mock('@/store', () => ({}))
const h = vi.hoisted(() => ({
  features: ['ai_speaking'] as string[],
  recorder: { state: 'idle', seconds: 0, level: 0, blob: null as Blob | null, url: null as string | null, start: vi.fn(), stop: vi.fn(), reset: vi.fn() },
}))
vi.mock('@/services/featuresApi', () => ({ useFeaturesQuery: () => ({ data: h.features, isLoading: false }) }))
vi.mock('@/components/dashboard/DashboardLayout', () => ({ DashboardLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/speaking', async (orig) => {
  const real = await orig<typeof import('@/lib/speaking')>()
  return { ...real, encodeRecording: vi.fn(async () => ({ blob: new Blob(['wav'], { type: 'audio/wav' }), filename: 'answer.wav', seconds: 14 })) }
})
vi.mock('./useRecorder', () => ({ useRecorder: () => h.recorder }))

import i18n from '@/i18n'
import { SpeakingQuestionV2 } from './SpeakingQuestionV2'
import type { ExamAnswer } from '../ExamV2'
import { MyUsagePageV2 } from '../MyUsagePageV2'

const QUESTION: Question = {
  id: 7, question_type: 'SPEAKING', text: 'Read this sentence aloud', image: null, order: 2, max_selections: null, marks: '10.00',
  expected_time_seconds: null, choices: [],
  speaking: { reference_text: 'I would like to book a table for two, please.', language: 'en-US', max_recording_seconds: 30, max_attempts: 3, attempts_made: 0, criteria_points: { accuracy: '4', fluency: '3', completeness: '3' } },
}
const RESULT = {
  id: 91, status: 'ready', attempt_no: 1, recording_seconds: 14, created_at: '2026-12-20T10:00:00Z', attempts_left: 2,
  points: { accuracy: '3.00', fluency: '2.00', completeness: '3.00' }, total_points: '8.00', max_points: '10.00',
  evaluation: 'قراءتك واضحة.', transcript: 'I would like to book a table for two please', word_errors: [{ word: 'table', type: 'mispronunciation' }, { word: 'please', type: 'mispronunciation' }],
}

type Call = { method: string; url: string; attemptNo?: string | null }
let calls: Call[] = []
// the attempt_no of each upload body, read where it is built (a FormData is opaque once it is a Request)
const sentAttemptNos: (string | null)[] = []
const sentTakeIds: string[] = []
const realAppend = FormData.prototype.append
FormData.prototype.append = function (this: FormData, name: string, ...rest: unknown[]) {
  if (name === 'attempt_no') sentAttemptNos.push(String(rest[0]))
  if (name === 'take_id') sentTakeIds.push(String(rest[0]))
  return (realAppend as (...a: unknown[]) => void).call(this, name, ...rest)
} as typeof FormData.prototype.append
let answers: Record<string, { status: number; body: unknown }> = {}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const req = input instanceof Request ? input : new Request(input, init)
  const url = new URL(req.url).pathname
  calls.push({ method: req.method, url, attemptNo: req.method === 'POST' ? sentAttemptNos.shift() : undefined })
  const a = answers[`${req.method} ${url}`] ?? { status: 404, body: {} }
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } })
}

const store = () => configureStore({
  reducer: { [baseApi.reducerPath]: baseApi.reducer, auth: () => ({ token: 'fixture' }) },
  middleware: (gdm) => gdm().concat(baseApi.middleware),
})

function card(q: Question = QUESTION, onChange = vi.fn(), onNext?: () => void, onResult?: () => void, submitted = false, onPaused?: (id: number, on: boolean) => void, sittingStart?: string, answer?: ExamAnswer, confirmStart?: () => Promise<boolean>) {
  return render(
    <Provider store={store()}>
      <MemoryRouter initialEntries={['/courses/1/assessments/9']}>
        <Routes>
          <Route path="/courses/:courseId/assessments/:assessmentId" element={
            <SpeakingQuestionV2 question={q} index={1} answer={answer} marked={false} onChange={onChange} onMark={() => undefined} onNext={onNext} onResult={onResult} submitted={submitted} onPaused={onPaused} sittingStart={sittingStart} confirmStart={confirmStart} />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  )
}

const BASE = '/api/courses/1/assessments/9/speaking/7/recordings/'
const USAGE = '/api/students/me/speaking-usage/'

beforeEach(async () => {
  calls = []
  h.features = ['ai_speaking']
  h.recorder = { state: 'idle', seconds: 0, level: 0, blob: null, url: null, start: vi.fn(), stop: vi.fn(), reset: vi.fn() }
  answers = { [`GET ${USAGE}`]: { status: 200, body: { used_minutes: 12, remaining_minutes: 8, allowance_minutes: 20, resets_on: '2027-01-14' } } }
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  await i18n.changeLanguage('en')
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('feature off', () => {
  it('renders nothing and makes no request', async () => {
    h.features = []
    const { container } = card()
    await new Promise((r) => setTimeout(r, 30))
    expect(container.innerHTML).toBe('')
    expect(calls).toEqual([])
  })
})

describe('recorder', () => {
  it('idle: the reference text, the hint with attempts and the cap, record enabled, send disabled', async () => {
    card()
    expect(await screen.findByText('Read this sentence aloud')).toBeTruthy()
    expect(screen.getByText('Attempt 1 of 3 · up to 30 s.')).toBeTruthy()
    expect(document.querySelector('[data-speaking-reference]')).toHaveTextContent('I would like to book a table for two, please.')
    fireEvent.click(screen.getByRole('button', { name: 'Record' }))
    expect(h.recorder.start).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Send for review' })).toBeDisabled()
  })

  it('shows the question language as a chip and sets the text direction from it', async () => {
    const fr: Question = { ...QUESTION, speaking: { ...QUESTION.speaking!, reference_text: 'Je voudrais un café.', language: 'fr-FR', language_name: 'Français' } }
    const { unmount } = card(fr)
    await screen.findByText('Read this sentence aloud')
    const chip = document.querySelector('[data-speaking-language="fr-FR"]') as HTMLElement
    expect(chip).toHaveTextContent('Français')
    expect(document.querySelector('[data-speaking-reference]')).toHaveAttribute('dir', 'ltr')
    unmount()
    const ar: Question = { ...QUESTION, speaking: { ...QUESTION.speaking!, reference_text: 'مرحبا بكم', language: 'ar-EG', language_name: 'العربية (مصر)' } }
    card(ar)
    await screen.findByText('Read this sentence aloud')
    expect(document.querySelector('[data-speaking-language="ar-EG"]')).toHaveTextContent('العربية (مصر)')
    expect(document.querySelector('[data-speaking-reference]')).toHaveAttribute('dir', 'rtl')
  })

  it('an older backend without a language name still shows the code', async () => {
    card()
    await screen.findByText('Read this sentence aloud')
    expect(document.querySelector('[data-speaking-language="en-US"]')).toHaveTextContent('en-US')
  })

  it('no microphone or MediaRecorder: a friendly message, the page stays', async () => {
    h.recorder.state = 'unsupported'
    card()
    expect(await screen.findByText(/Recording is not available in this browser/)).toBeTruthy()
    expect(screen.getByText('Read this sentence aloud')).toBeTruthy()
  })

  it('recording: the stop button and the Recording status', async () => {
    h.recorder.state = 'recording'
    h.recorder.seconds = 14
    card()
    expect(await screen.findByRole('button', { name: 'Stop recording' })).toBeTruthy()
    expect(screen.getByText('Recording')).toBeTruthy()
    expect(screen.getByText('0:14 / 0:30')).toBeTruthy()
  })

  it('recorded: send uploads to the LMS endpoint only and records the answer', async () => {
    h.recorder.state = 'recorded'
    h.recorder.seconds = 14
    h.recorder.blob = new Blob(['x'], { type: 'audio/webm' })
    h.recorder.url = 'blob:fixture'
    answers[`POST ${BASE}`] = { status: 201, body: { id: 91, status: 'pending', attempt_no: 1, recording_seconds: 14, created_at: '2026-12-20T10:00:00Z', attempts_left: 2 } }
    answers[`GET ${BASE}91/`] = { status: 200, body: { id: 91, status: 'pending', attempt_no: 1, recording_seconds: 14, created_at: '2026-12-20T10:00:00Z', attempts_left: 2 } }
    const onChange = vi.fn()
    card(QUESTION, onChange)
    fireEvent.click(await screen.findByRole('button', { name: 'Send for review' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ selectedIds: [], text: '', recordingId: 91 }))
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([BASE])
    expect(await screen.findByText('Your answer is under review')).toBeTruthy()
  })
})

describe('a retry after a lost response', () => {
  it('sends the SAME attempt_no again, so the backend does not spend a new attempt', async () => {
    h.recorder.state = 'recorded'
    h.recorder.seconds = 9
    h.recorder.blob = new Blob(['x'], { type: 'audio/webm' })
    answers[`POST ${BASE}`] = { status: 500, body: {} } // the response was lost / the call failed
    card({ ...QUESTION, speaking: { ...QUESTION.speaking!, attempts_made: 1 } })
    fireEvent.click(await screen.findByRole('button', { name: 'Send for review' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1))
    await screen.findByText(/could not send|try again/i)
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2))
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.attemptNo)).toEqual(['2', '2'])
    const [a, b] = sentTakeIds.slice(-2)
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(b).toBe(a)
    // "Record again" makes new audio: it is a new take, never a resend of the one that was lost
    h.recorder.blob = new Blob(['y'], { type: 'audio/webm' })
    fireEvent.click(screen.getByRole('button', { name: 'Record again' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Send for review' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(3))
    expect(sentTakeIds.at(-1)).not.toBe(a)
  })
  it('every attempt was used by takes whose answers were lost: shows the last one and makes it the answer', async () => {
    h.recorder.state = 'recorded'
    h.recorder.seconds = 9
    h.recorder.blob = new Blob(['x'], { type: 'audio/webm' })
    answers[`POST ${BASE}`] = { status: 403, body: { code: 'max_attempts', latest_recording_id: 91 } }
    answers[`GET ${BASE}91/`] = { status: 200, body: { ...RESULT, attempts_left: 0 } }
    const onChange = vi.fn()
    card(QUESTION, onChange)
    fireEvent.click(await screen.findByRole('button', { name: 'Send for review' }))
    await waitFor(() => expect(document.querySelector('[data-speaking-result]')).toBeTruthy())
    expect(screen.getByText('You have used all your attempts for this question.')).toBeTruthy()
    expect(onChange).toHaveBeenCalledWith({ selectedIds: [], text: '', recordingId: 91 })
  })
  it('a recording waits for the start of the exam; if the start fails it stays on the page, unsent', async () => {
    h.recorder.state = 'recorded'
    h.recorder.seconds = 9
    h.recorder.blob = new Blob(['x'], { type: 'audio/webm' })
    answers[`POST ${BASE}`] = { status: 201, body: { ...RESULT, status: 'pending' } }
    const posts = () => calls.filter((c) => c.method === 'POST').length
    let confirm: (ok: boolean) => void = () => undefined
    const asked = vi.fn(() => new Promise<boolean>((r) => { confirm = r }))
    card(QUESTION, vi.fn(), undefined, undefined, false, undefined, undefined, undefined, asked)
    fireEvent.click(await screen.findByRole('button', { name: 'Send for review' }))
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(posts()).toBe(0)
    confirm(false)
    expect(await screen.findByText(/could not send/i)).toBeTruthy()
    expect(posts()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Send for review' }))
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2))
    confirm(true)
    await waitFor(() => expect(posts()).toBe(1))
  })
  it('a recording of the sitting before is neither shown nor made the answer', async () => {
    answers[`GET ${BASE}91/`] = { status: 200, body: RESULT }
    const q = { ...QUESTION, speaking: { ...QUESTION.speaking!, latest_recording_id: 91 } }
    const onChange = vi.fn()
    card(q, onChange, undefined, undefined, false, undefined, '2026-12-20T10:00:01Z')   // RESULT was made at 10:00:00
    await waitFor(() => expect(calls.some((c) => c.url === `${BASE}91/`)).toBe(true))
    await new Promise((r) => setTimeout(r, 50))
    expect(document.querySelector('[data-speaking-result]')).toBeNull()
    expect(document.querySelector('[data-speaking-recorder]')).toBeTruthy()
    expect(onChange).not.toHaveBeenCalled()
  })
  it('a recording of the sitting before that already became the answer is taken out of it', async () => {
    answers[`GET ${BASE}91/`] = { status: 200, body: RESULT }
    const onChange = vi.fn()
    card(QUESTION, onChange, undefined, undefined, false, undefined, '2026-12-20T10:00:01Z', { selectedIds: [], text: '', recordingId: 91 })
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ selectedIds: [], text: '' }))
    expect(onChange).toHaveBeenCalledTimes(1)
  })
  it('a recording the page finds on load becomes the answer, once; a submitted card changes nothing', async () => {
    answers[`GET ${BASE}91/`] = { status: 200, body: RESULT }
    const q = { ...QUESTION, speaking: { ...QUESTION.speaking!, latest_recording_id: 91 } }
    const onChange = vi.fn()
    card(q, onChange)
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    cleanup()
    const after = vi.fn()
    card(q, after, undefined, undefined, true)
    await waitFor(() => expect(document.querySelector('[data-speaking-result]')).toBeTruthy())
    expect(after).not.toHaveBeenCalled()
  })
})

describe('encoding', () => {
  it('a recording that cannot be encoded shows a friendly error, sends nothing, and can be recorded again', async () => {
    const { EncodeError, encodeRecording } = await import('@/lib/speaking')
    vi.mocked(encodeRecording).mockRejectedValueOnce(new EncodeError('no AudioContext'))
    h.recorder.state = 'recorded'
    h.recorder.seconds = 9
    h.recorder.blob = new Blob(['x'], { type: 'audio/webm' })
    card()
    fireEvent.click(await screen.findByRole('button', { name: 'Send for review' }))
    expect(await screen.findByText(/could not prepare this recording/)).toBeTruthy()
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
    expect(screen.getByRole('button', { name: 'Record again' })).toBeEnabled()
  })
})

describe('result', () => {
  it('ready: points per criterion, the score, words to practise, the Arabic evaluation and tries left', async () => {
    answers[`GET ${BASE}91/`] = { status: 200, body: RESULT }
    card({ ...QUESTION, speaking: { ...QUESTION.speaking!, latest_recording_id: 91, attempts_made: 1 } })
    expect(await screen.findByText('Accuracy')).toBeTruthy()
    expect(screen.getByText('3/4')).toBeTruthy() // the maximum comes from the question's criteria_points
    expect(screen.getAllByRole('progressbar')).toHaveLength(3)
    expect(document.querySelector('[data-speaking-score]')).toHaveTextContent('8/10')
    expect(screen.getByText('قراءتك واضحة.')).toBeTruthy()
    expect(screen.getByText('table')).toHaveClass('text-ui-bad')
    fireEvent.click(screen.getByText('table'))
    expect(document.querySelector('[data-word-explanation]')).toHaveTextContent('table: This word was not clear. Practise it again.')
    expect(screen.getByRole('button', { name: 'Try again · 2 left' })).toBeTruthy()
  })

  it('without criteria_points the rows show points only, no bar', async () => {
    answers[`GET ${BASE}91/`] = { status: 200, body: RESULT }
    card({ ...QUESTION, speaking: { ...QUESTION.speaking!, latest_recording_id: 91, criteria_points: undefined } })
    expect((await screen.findAllByText('3')).length).toBe(2)
    expect(screen.queryAllByRole('progressbar')).toHaveLength(0)
  })

  it('failed: says so and offers to record again', async () => {
    answers[`GET ${BASE}91/`] = { status: 200, body: { id: 91, status: 'failed', attempt_no: 1, recording_seconds: 14, created_at: '2026-12-20T10:00:00Z', attempts_left: 2, error: 'provider' } }
    card({ ...QUESTION, speaking: { ...QUESTION.speaking!, latest_recording_id: 91 } })
    expect(await screen.findByText(/could not review this recording/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Record again' })).toBeTruthy()
  })
})

describe('minutes used up (screen 62)', () => {
  it('pauses the question with the banner, the teacher policy line and a skip', async () => {
    answers[`GET ${USAGE}`] = { status: 200, body: { used_minutes: 20, remaining_minutes: 0, allowance_minutes: 20, resets_on: '2027-01-14' } }
    const onNext = vi.fn()
    card({ ...QUESTION, speaking: { ...QUESTION.speaking!, out_of_minutes_policy: 'zero' } }, vi.fn(), onNext)
    expect(await screen.findByText('Your speaking minutes are used up')).toBeTruthy()
    expect(document.querySelector('[data-speaking-policy]')).toHaveAttribute('data-speaking-policy', 'zero')
    expect(screen.getByText('This question counts as zero in your exam score.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Record' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Skip to next question' }))
    expect(onNext).toHaveBeenCalled()
  })

  it('the upload refused with minutes_used_up pauses the question', async () => {
    h.recorder.state = 'recorded'
    h.recorder.seconds = 9
    h.recorder.blob = new Blob(['x'], { type: 'audio/webm' })
    answers[`POST ${BASE}`] = { status: 403, body: { code: 'minutes_used_up', out_of_minutes_policy: 'remove_from_total' } }
    card()
    fireEvent.click(await screen.findByRole('button', { name: 'Send for review' }))
    expect(await screen.findByText('Your speaking minutes are used up')).toBeTruthy()
    expect(screen.getByText('This question is removed from the exam total, so your score is not affected.')).toBeTruthy()
  })

  const READY = { id: 91, status: 'ready', attempt_no: 1, recording_seconds: 14, created_at: '2026-12-20T10:00:00Z', attempts_left: 2, points: { accuracy: '3', fluency: '2', completeness: '3' }, evaluation: 'x' }
  const answered = { ...QUESTION, speaking: { ...QUESTION.speaking!, latest_recording_id: 91 } }

  it('a retake refused for minutes: says so, goes back to the answer that counts, and offers no other try', async () => {
    h.recorder.state = 'recorded'
    h.recorder.seconds = 9
    h.recorder.blob = new Blob(['x'], { type: 'audio/webm' })
    answers[`GET ${BASE}91/`] = { status: 200, body: READY }
    answers[`POST ${BASE}`] = { status: 403, body: { code: 'minutes_used_up', out_of_minutes_policy: 'zero' } }
    const onPaused = vi.fn(), onChange = vi.fn()
    card(answered, onChange, undefined, undefined, false, onPaused)
    fireEvent.click(await screen.findByRole('button', { name: /Try again/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Send for review' }))
    expect(await screen.findByText('Your speaking minutes are used up')).toBeTruthy()
    expect(screen.getByText('Your last recording stays as your answer to this question.')).toBeTruthy()
    expect(document.querySelector('[data-speaking-policy]')).toBeNull()   // the policy is for a question without an answer
    expect(document.querySelector('[data-speaking-card]')).toHaveAttribute('data-speaking-card', 'ready')
    expect(screen.queryByRole('button', { name: /Try again|Send for review/ })).toBeNull()
    expect(h.recorder.reset).toHaveBeenCalled()
    expect(onPaused).not.toHaveBeenCalledWith(7, true)   // the question has an answer: the submit asks for nothing
  })

  it('no minutes left and an answer is in: no retake is offered; once submitted nothing is said', async () => {
    answers[`GET ${USAGE}`] = { status: 200, body: { used_minutes: 20, remaining_minutes: 0, allowance_minutes: 20, resets_on: '2027-01-14' } }
    answers[`GET ${BASE}91/`] = { status: 200, body: READY }
    const { unmount } = card(answered)
    expect(await screen.findByText('Your last recording stays as your answer to this question.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull()
    unmount()
    card(answered, vi.fn(), undefined, undefined, true)
    await waitFor(() => expect(document.querySelector('[data-speaking-card="ready"]')).not.toBeNull())
    expect(screen.queryByText('Your speaking minutes are used up')).toBeNull()
  })
})

describe('My usage page', () => {
  const page = () => render(
    <Provider store={store()}>
      <MemoryRouter initialEntries={['/my-usage']}>
        <Routes>
          <Route path="/my-usage" element={<MyUsagePageV2 />} />
          <Route path="/dashboard" element={<p>home</p>} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  )

  it('hidden by the teacher (404): the student is sent home', async () => {
    answers[`GET ${USAGE}`] = { status: 404, body: {} }
    page()
    expect(await screen.findByText('home')).toBeTruthy()
  })

  it('shows the minutes used, left, the renewal date and the recent recordings', async () => {
    answers[`GET ${USAGE}`] = { status: 200, body: {
      used_minutes: 12, remaining_minutes: 8, allowance_minutes: 20, resets_on: '2027-01-14',
      recent_recordings: [{ id: 1, question_id: 7, exam_title: 'Ordering at a restaurant', created_at: '2026-12-20T10:00:00Z', status: 'ready', recording_seconds: 14 }],
    } }
    page()
    expect(await screen.findByText('of 20 min used this month')).toBeTruthy()
    expect(document.querySelector('[data-usage-used]')).toHaveTextContent('12')
    expect(document.querySelector('[data-usage-left]')).toHaveTextContent('Left 8 min')
    expect(document.querySelector('[data-usage-renews]')).toHaveTextContent('Renews on 14 Jan')
    expect(document.querySelectorAll('[data-usage-row]')).toHaveLength(1)
    expect(screen.getByText('0:14')).toBeTruthy()
  })
})

describe('the result is in (QA SP1)', () => {
  it('tells the exam once, and not while the recording is under review', async () => {
    const q = { ...QUESTION, speaking: { ...QUESTION.speaking!, latest_recording_id: 91 } }
    const onResult = vi.fn()
    answers[`GET ${BASE}91/`] = { status: 200, body: { id: 91, status: 'pending', attempt_no: 1, recording_seconds: 14, created_at: '', attempts_left: 2 } }
    card(q, vi.fn(), undefined, onResult)
    await waitFor(() => expect(document.querySelector('[data-speaking-pending]')).toBeTruthy())
    expect(onResult).not.toHaveBeenCalled()
    cleanup()
    answers[`GET ${BASE}91/`] = { status: 200, body: RESULT }
    card(q, vi.fn(), undefined, onResult)
    await waitFor(() => expect(document.querySelector('[data-speaking-result]')).toBeTruthy())
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1))
  })
})

describe('after the exam is submitted (QA SP2)', () => {
  const withRec = { ...QUESTION, speaking: { ...QUESTION.speaking!, latest_recording_id: 91 } }
  const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent || b.getAttribute('aria-label'))

  it('the result shows with no way to record again', async () => {
    answers[`GET ${BASE}91/`] = { status: 200, body: RESULT }
    card(withRec, vi.fn(), undefined, undefined, true)
    await waitFor(() => expect(document.querySelector('[data-speaking-result]')).toBeTruthy())
    expect(buttons()).toEqual(['table', 'please'])   // only the wrong words, which open their explanation
    cleanup()
    card(withRec)   // the same recording inside the exam: attempts are left
    expect(await screen.findByRole('button', { name: /Try again/ })).toBeTruthy()
  })
  it('a failed recording goes to the teacher, not back to the recorder', async () => {
    answers[`GET ${BASE}91/`] = { status: 200, body: { id: 91, status: 'failed', attempt_no: 1, recording_seconds: 14, created_at: '', attempts_left: 2 } }
    card(withRec, vi.fn(), undefined, undefined, true)
    expect(await screen.findByText('We could not review this recording. Your teacher will mark it.')).toBeTruthy()
    expect(buttons()).toEqual([])
  })
  it('no recording: says so, no recorder', () => {
    card(QUESTION, vi.fn(), undefined, undefined, true)
    expect(screen.getByText('No recording was sent for this question.')).toBeTruthy()
    expect(document.querySelector('[data-speaking-recorder]')).toBeNull()
  })
})

describe('the exam is told when the recorder is paused (QA B1)', () => {
  it('paused with no minutes left, not paused with some', async () => {
    const onPaused = vi.fn()
    card(QUESTION, vi.fn(), undefined, undefined, false, onPaused)
    await screen.findByRole('button', { name: 'Record' })
    expect(onPaused).toHaveBeenLastCalledWith(7, false)
    cleanup()
    answers[`GET ${USAGE}`] = { status: 200, body: { used_minutes: 20, remaining_minutes: 0, allowance_minutes: 20, resets_on: '2027-01-14' } }
    card(QUESTION, vi.fn(), undefined, undefined, false, onPaused)
    await waitFor(() => expect(onPaused).toHaveBeenLastCalledWith(7, true))
  })
})

describe('the exam was submitted in another tab', () => {
  it('says so instead of blaming the connection', async () => {
    h.recorder.state = 'recorded'
    h.recorder.seconds = 9
    h.recorder.blob = new Blob(['x'], { type: 'audio/webm' })
    answers[`POST ${BASE}`] = { status: 403, body: { code: 'exam_submitted' } }
    card()
    fireEvent.click(await screen.findByRole('button', { name: 'Send for review' }))
    expect(await screen.findByText(/already submitted/)).toBeTruthy()
    expect(screen.queryByText(/Check your connection/)).toBeNull()
  })
})

it('the pronunciation guide takes the place of the plain text before recording, and only when the server sends one', () => {
  card()
  expect(document.querySelector('[data-pronunciation-guide]')).toBeNull()
  cleanup()
  const guide = { rhythm: { marks: [{ after: 2, mark: 'short_pause' as const }], notes: [] }, audio_url: null, audio_seconds: null }
  const q = { ...QUESTION, speaking: { ...QUESTION.speaking!, guide } }
  card(q)
  expect(document.querySelectorAll('[data-speaking-reference]')).toHaveLength(1)
  expect(document.querySelector('[data-pronunciation-guide]')).not.toBeNull()
  cleanup()
  card(q, undefined, undefined, undefined, true)   // handed in: nothing to prepare for
  expect(document.querySelector('[data-pronunciation-guide]')).toBeNull()
})

describe('minutes added since the last answer (QA G2)', () => {
  it('opening the question again asks for the minutes and shows the recorder', async () => {
    answers[`GET ${USAGE}`] = { status: 200, body: { used_minutes: 20, remaining_minutes: 0, allowance_minutes: 20, resets_on: '2027-01-14' } }
    const same = store()
    const open = () => render(
      <Provider store={same}>
        <MemoryRouter initialEntries={['/courses/1/assessments/9']}>
          <Routes><Route path="/courses/:courseId/assessments/:assessmentId" element={
            <SpeakingQuestionV2 question={QUESTION} index={1} answer={undefined} marked={false} onChange={vi.fn()} onMark={() => undefined} />} /></Routes>
        </MemoryRouter>
      </Provider>)
    const view = open()
    expect(await screen.findByText('Your speaking minutes are used up')).toBeTruthy()
    view.unmount()
    answers[`GET ${USAGE}`] = { status: 200, body: { used_minutes: 20, remaining_minutes: 10, allowance_minutes: 30, resets_on: '2027-01-14' } }
    open()
    await waitFor(() => expect(screen.queryByText('Your speaking minutes are used up')).toBeNull())
    expect((screen.getByRole('button', { name: 'Record' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('also when the exam itself was loaded without minutes: the answer of now wins', async () => {
    const q = { ...QUESTION, speaking: { ...QUESTION.speaking!, minutes_used_up: true, resets_on: '2027-01-14' } }
    answers[`GET ${USAGE}`] = { status: 200, body: { used_minutes: 20, remaining_minutes: 10, allowance_minutes: 30, resets_on: '2027-01-14', minutes_used_up: false } }
    card(q)
    expect(screen.getByText('Your speaking minutes are used up')).toBeTruthy()   // until the server has answered
    await waitFor(() => expect(screen.queryByText('Your speaking minutes are used up')).toBeNull())
    expect((screen.getByRole('button', { name: 'Record' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('an empty pool of the academy still closes it, whatever the student has left', async () => {
    answers[`GET ${USAGE}`] = { status: 200, body: { used_minutes: 0, remaining_minutes: 20, allowance_minutes: 20, resets_on: null, minutes_used_up: true } }
    card()
    expect(await screen.findByText('Your speaking minutes are used up')).toBeTruthy()
  })
})
