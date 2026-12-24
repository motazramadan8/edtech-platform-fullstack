/**
 * The Speaking screens shot against a REAL backend (run.mjs --real URL): the local demo of docs/LOCAL_DEMO_DATA.md
 * (seed_demo, SPEAKING_DEMO=1, the signed features exams + ai_speaking). Nothing here is a made-up answer: the ids are
 * looked up through the API, the demo students are the ones seed_demo documents (phones 0100000xxxx, the shared demo
 * password). A screen may carry `patch` ([[path regex, (json) => json]]) for a state the demo cannot be in at shot
 * time (a recording still pending inside an open exam, minutes used up); the screens that do say so in the
 * Differences table.
 */
import { SCREENS } from './fixtures.mjs'

/** PATCHED: the demo reviewer sends no word_errors[].explanation; these are the texts a service would send (the exact seed change is in the Differences table). */
const EXPLAIN = { mispronunciation: (w) => `اتسمعت "${w}" مش واضحة. الصوت محتاج يبقى أوضح.`, omission: (w) => `كلمة "${w}" اتنسيت أو اتقالت بسرعة.` }
const withExplanations = [/\/exam-review\/attempts\/\d+\/$/, (j) => ({ ...j, records: j.records.map((r) => (r.speaking?.word_errors ? { ...r, speaking: { ...r.speaking, word_errors: r.speaking.word_errors.map((w) => ({ ...w, explanation: w.explanation ?? EXPLAIN[w.type]?.(w.word) })) } } : r)) })]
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
    // the newest recording of a student, as the student's own usage page lists it (ids change with every seed)
    const recOf = async (phone) => (await api(real, await login(real, password, phone), '/api/students/me/speaking-usage/')).recent_recordings[0].id
    const [okId, failId] = [await recOf(STUDENT_PHONES.result), await recOf(STUDENT_PHONES.failed)]
    const exam = { path: '/courses/6/assessments/13', ready: '[data-ui="v2"] main h1', widths: [1440] }
    const speakingOf = (over) => [/^\/api\/courses\/6\/assessments\/13\/$/, (j) => ({ ...j, questions: j.questions.map((q) => (q.question_type === 'SPEAKING' ? { ...q, speaking: { ...q.speaking, ...over } } : q)) })]
    const screen = (user, script, patch = [], ready = '[data-speaking-card]') => ({ ...exam, realUser: user, before: { script, ready }, patch })
    return {
      'speaking-idle': screen(STUDENT_PHONES.fresh, OPEN_SPEAKING),
      'speaking-recording': screen(STUDENT_PHONES.fresh, FAKE_MIC),
      // A recording belongs to the exam run that made it: starting the exam in the shot opens a new run (attempts_made 0). The
      // exam payload is patched to the run the recording was made in (latest_recording_id, attempts_made); the recording itself is the real JSON
      'speaking-pending': screen(STUDENT_PHONES.result, OPEN_SPEAKING, [speakingOf({ latest_recording_id: okId, attempts_made: 1 }), [new RegExp(`/recordings/${okId}/$`), (j) => ({ id: j.id, status: 'pending', attempt_no: j.attempt_no, recording_seconds: j.recording_seconds, created_at: j.created_at, attempts_left: j.attempts_left })]], '[data-speaking-card="pending"]'),
      'speaking-result': screen(STUDENT_PHONES.result, OPEN_SPEAKING, [speakingOf({ latest_recording_id: okId, attempts_made: 1 })], '[data-speaking-result]'),
      'speaking-failed': screen(STUDENT_PHONES.failed, OPEN_SPEAKING, [speakingOf({ latest_recording_id: failId, attempts_made: 1 })], '[data-speaking-card="failed"]'),
      // 01000005106 has used all 20 minutes: the real usage locks the card, no patch
      'speaking-used-up': screen(STUDENT_PHONES.ranOut, OPEN_SPEAKING, [], '[data-speaking-used-up]'),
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
  const fromFixtures = (name) => { const { fixtures: _f, ...rest } = SCREENS.dashboard[name]
    // the paused-students rows exist only while a student is paused; the demo has none: wait for the pool meter instead
    return { ...rest, ready: rest.ready.replace('[data-student]', '[role="meter"]'), realUser: OWNER } }
  return {
    speakingQuestion: fromFixtures('speakingQuestion'),
    aiMinutes: fromFixtures('aiMinutes'),
    aiMinutesRequest: fromFixtures('aiMinutesRequest'),
    speakingReview: await review(STUDENT_PHONES.ready2, { patch: [withExplanations] }),
    speakingReviewWeak: await review(STUDENT_PHONES.weak, { patch: [withExplanations] }),
    speakingReviewPending: await review(STUDENT_PHONES.pending),
    grading: await grading(STUDENT_PHONES.ready2),
    gradingRanOut: await grading(STUDENT_PHONES.ranOut),
    // the banner first (undecided), then the same page after the decision is applied for real
    speakingReviewRanOut: await review(STUDENT_PHONES.ranOut),
    speakingReviewDecided: await review(STUDENT_PHONES.ranOut, { before: { script: APPLY_DECISION, ready: '[data-decided]' } }),
  }
}
