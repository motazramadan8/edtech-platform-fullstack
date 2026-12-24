/**
 * The Speaking screens shot against a REAL backend (run.mjs --real URL): the local demo of docs/LOCAL_DEMO_DATA.md
 * (seed_demo, SPEAKING_DEMO=1, the signed features exams + ai_speaking). Nothing here is a made-up answer: the ids are
 * looked up through the API, the demo students are the ones seed_demo documents (phones 0100000xxxx, the shared demo
 * password). A screen may carry `patch` ([[path regex, (json) => json]]) for a state the demo cannot be in at shot
 * time (a recording still pending inside an open exam, minutes used up); the screens that do say so in the
 * Differences table.
 */
import { SCREENS } from './fixtures.mjs'

const OWNER = '01000005001'
const STUDENT_PHONES = { ready2: '01000005101', weak: '01000005102', pending: '01000005103', failed: '01000005104', result: '01000005105', ranOut: '01000005106', fresh: '01000005107' }

async function api(real, token, path) {
  const r = await fetch(`${real}${path}`, { headers: { authorization: `Bearer ${token}` } })
  if (!r.ok) throw new Error(`${path}: ${r.status}`)
  return r.json()
}
async function login(real, password, phone) {
  const r = await fetch(`${real}/api/auth/login/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone_number: phone, password }) })
  if (!r.ok) throw new Error(`login ${phone}: ${r.status}`)
  return (await r.json()).access
}

/** Start the exam, then step to the Speaking question (the real exam has two plain questions before it). */
const OPEN_SPEAKING = `async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const b = [...document.querySelectorAll('[data-ui="v2"] main button')].at(-1); b && b.click()
  for (let i = 0; i < 50 && !document.querySelector('[aria-current="step"]'); i++) await sleep(100)
  for (let i = 0; i < 6 && !document.querySelector('[data-speaking-card]'); i++) {
    document.querySelector('[aria-current="step"]')?.nextElementSibling?.click()
    await sleep(400)
  }
  for (let i = 0; i < 50 && !document.querySelector('[data-speaking-card]'); i++) await sleep(100)
}`
const FAKE_MIC = `async () => {
  // a real MediaRecorder on a generated tone: headless Chrome has no microphone (the recording is never uploaded)
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  navigator.mediaDevices.getUserMedia = async () => { const ctx = new AudioContext(); const dest = ctx.createMediaStreamDestination(); const osc = ctx.createOscillator(); osc.connect(dest); osc.start(); return dest.stream }
  await (${OPEN_SPEAKING})()
  document.querySelector('[data-speaking-recorder] button')?.click()
  await sleep(2300)
}`
const APPLY_DECISION = `async () => {
  // the teacher applies "remove from the exam total" through the real grade call, then the page shows the saved decision
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const banner = document.querySelector('[data-decision] button')
  if (banner) { banner.click() }
  for (let i = 0; i < 80 && !document.querySelector('[data-decided]'); i++) await sleep(100)
}`

export async function realScreens(real, password, app) {
  if (app === 'student') {
    const exam = { path: '/courses/6/assessments/13', ready: '[data-ui="v2"] main h1', widths: [1440] }
    const speakingOf = (over) => [/^\/api\/courses\/6\/assessments\/13\/$/, (j) => ({ ...j, questions: j.questions.map((q) => (q.question_type === 'SPEAKING' ? { ...q, speaking: { ...q.speaking, ...over } } : q)) })]
    const screen = (user, script, patch = []) => ({ ...exam, realUser: user, before: { script, ready: '[data-speaking-card]' }, patch })
    return {
      'speaking-idle': screen(STUDENT_PHONES.fresh, OPEN_SPEAKING),
      'speaking-recording': screen(STUDENT_PHONES.fresh, FAKE_MIC),
      // 01000005103 has a recording still pending, but inside a submitted exam; the open run of 01000005105 is patched to the pending state
      'speaking-pending': screen(STUDENT_PHONES.result, OPEN_SPEAKING, [[/\/recordings\/12\/$/, (j) => ({ id: j.id, status: 'pending', attempt_no: j.attempt_no, recording_seconds: j.recording_seconds, created_at: j.created_at, attempts_left: j.attempts_left })]]),
      'speaking-result': screen(STUDENT_PHONES.result, OPEN_SPEAKING),
      'speaking-failed': screen(STUDENT_PHONES.failed, OPEN_SPEAKING),
      'speaking-used-up': screen(STUDENT_PHONES.fresh, OPEN_SPEAKING, [speakingOf({ minutes_used_up: true }), [/\/speaking-usage\/$/, (j) => ({ ...j, used_minutes: j.allowance_minutes, remaining_minutes: 0 })]]),
      'speaking-usage': { path: '/my-usage', ready: '[data-screen="usage-v2"] [data-usage-row]', realUser: STUDENT_PHONES.ready2 },
    }
  }
  const t = await login(real, password, OWNER)
  const attemptOf = async (phone) => {
    const s = (await api(real, t, `/api/dashboard/exam-review/students/?page=1&search=${phone}`)).results.find((x) => x.phone === phone)
    const list = await api(real, t, `/api/dashboard/exam-review/attempts/?user=${s.user_id}&page=1`)
    const a = list.results.find((x) => /Speaking|نطق/.test(x.assessment_title ?? ''))
    const detail = await api(real, t, `/api/dashboard/exam-review/attempts/${a.id}/`)
    const q = detail.records.find((r) => r.type === 'SPEAKING')
    return { user: s.user_id, attempt: a.id, question: q.id }
  }
  const review = async (phone, extra = {}) => {
    const { user, attempt, question } = await attemptOf(phone)
    return { path: `/exams/review/${user}/speaking/${question}?attempt=${attempt}`, ready: '[data-screen="speaking-review-v2"] [data-transcript], [data-screen="speaking-review-v2"] [data-decision], [data-screen="speaking-review-v2"] [data-decided]', realUser: OWNER, ...extra }
  }
  const grading = async (phone) => {
    const { user, attempt } = await attemptOf(phone)
    return { path: `/exams/review/${user}?attempt=${attempt}`, ready: '[data-speaking-answer]', realUser: OWNER }
  }
  const fromFixtures = (name) => { const { fixtures: _f, ...rest } = SCREENS.dashboard[name]; return { ...rest, realUser: OWNER } }
  return {
    speakingQuestion: fromFixtures('speakingQuestion'),
    aiMinutes: fromFixtures('aiMinutes'),
    aiMinutesRequest: fromFixtures('aiMinutesRequest'),
    speakingReview: await review(STUDENT_PHONES.ready2),
    speakingReviewWeak: await review(STUDENT_PHONES.weak),
    speakingReviewPending: await review(STUDENT_PHONES.pending),
    grading: await grading(STUDENT_PHONES.ready2),
    gradingRanOut: await grading(STUDENT_PHONES.ranOut),
    // the banner first (undecided), then the same page after the decision is applied for real
    speakingReviewRanOut: await review(STUDENT_PHONES.ranOut),
    speakingReviewDecided: await review(STUDENT_PHONES.ranOut, { before: { script: APPLY_DECISION, ready: '[data-decided]' } }),
  }
}
