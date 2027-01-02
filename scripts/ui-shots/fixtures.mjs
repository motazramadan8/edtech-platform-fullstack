/**
 * Made-up API answers for the screenshot run (docs/design/redesign.md §6.1). FIXTURE DATA: no real person,
 * phone, client or course. Every name says "Fixture"; every phone is 0100000000x. Never shown in the app.
 *
 * Each entry: [METHOD, path regex (after the API origin), body | (match, url) => body, status?].
 * The first match wins. An API path with no fixture answers 404 and is listed at the end of the run, so a
 * screen PR knows which fixture to add.
 */
const NOW = '2026-01-15T09:00:00Z'

/**
 * The fixtures' clock. Unpinned (the redesign run): real time. Pinned (`run.mjs --ui v1` sets UI_SHOTS_PIN_CLOCK
 * before loading this file): always NOW, and run.mjs starts every page's Date at NOW too, so "x minutes ago", day
 * labels and exam deadlines read the same on every screen of every run, however long the run takes.
 */
export const PINNED_NOW = process.env.UI_SHOTS_PIN_CLOCK ? Date.parse(NOW) : null
const clockNow = () => PINNED_NOW ?? Date.now()

const me = {
  id: 1, phone_number: '01000000001', display_name: 'Fixture Student', user_type: 'STUDENT', student_type: 'SCHOOL',
  is_active: true, date_joined: NOW, is_approved: true,
}

const course = (id, title, extra = {}) => ({
  id, title, description: `${title}: fixture course description.`, thumbnail: null, price: '300.00', is_free: false,
  has_access: true, is_enrolled: true, in_cart: false, is_for_all_systems: true, education_systems: [],
  english_level: null, english_level_name: null, order: id, module_count: 3, top_module_count: 3, lecture_count: 12,
  audiences: [], modules_preview: [{ id: id * 10 + 1, title: 'Fixture unit 1' }], created_at: NOW, ...extra,
})

const progress = (id, title, watched, total) => ({
  course_id: id, title, thumbnail: null, lectures_watched: watched, total_lectures: total,
  completion_pct: Math.round((watched / total) * 100), visit_count: watched * 2, watch_time_minutes: watched * 14,
  last_accessed: NOW, lessons_completed: Math.floor(watched * 0.6), // done: watched or marked (§24)
})

const unit = (id, title, extra = {}) => ({
  id, title, description: '', image: null, order: id, lecture_count: 4, document_count: 1, assessment_count: 1,
  lectures: [], documents: [], assessments: [], children: [], items: [], ...extra,
})

const treeItem = (placement_id, kind, id, title) => ({ placement_id, kind, order: placement_id, item: { id, title }, children: [] })

const result = (id, title, pct, review_status) => ({
  id, assessment_id: id, title, type: 'QUIZ', course_id: 1, course_title: 'Fixture Course A', submitted_at: NOW,
  duration_seconds: 600, grade_pct: pct, auto_pct: pct, marks_awarded: String(pct / 5), total_marks: '20',
  review_status, pending_count: review_status === 'PENDING' ? 1 : 0, teacher_feedback: '', reviewed_at: null,
  reviewed_by: null, answers_hidden: false,
})

/** Shop (cart, checkout, orders): fixture courses and orders; no real payment details. */
const cartWith = (n) => {
  const items = [
    { id: 1, added_at: NOW, course: { id: 3, title: 'Fixture Course C', thumbnail: null, price: '300.00', is_free: false, english_level_name: 'Fixture level B1', module_count: 3 } },
    { id: 2, added_at: NOW, course: { id: 4, title: 'Fixture Course D with a much longer title to check how the row wraps on a phone', thumbnail: null, price: '1250.00', is_free: false, english_level_name: null, module_count: 6 } },
  ].slice(0, n)
  const total = items.reduce((t, it) => t + Number(it.course.price), 0)
  return { id: 1, items, total: total.toFixed(2), item_count: items.length, updated_at: NOW }
}
const order = (id, status, proof_status, extra = {}) => ({
  id, reference: `FIX-${1000 + id}`, status, status_display: { PENDING: 'Fixture pending', PAID: 'Fixture paid', CANCELLED: 'Fixture cancelled' }[status],
  payment_method: 'INSTAPAY', payment_method_display: 'InstaPay', total_amount: '1550.00', created_at: NOW, paid_at: null,
  items: [
    { id: id * 10 + 1, course_id: 3, title: 'Fixture Course C', price: '300.00', thumbnail: null },
    { id: id * 10 + 2, course_id: null, title: 'Fixture removed course', price: '1250.00', thumbnail: null },
  ],
  proof_status, proof_url: proof_status === 'NONE' ? null : '/fixture-media/proof.png', proof_uploaded_at: proof_status === 'NONE' ? null : NOW,
  proof_rejection_reason: proof_status === 'REJECTED' ? 'Fixture reason: the screenshot is not readable.' : '', payment_reference: '',
  payment_details: status === 'PENDING' ? { instapay: 'fixture@instapay', wallet: '01000000009', instructions: 'Fixture instructions: send the exact amount and keep the receipt.' } : null,
  ...extra,
})

/** Flags for the shots: the redesign on, everything else at its default. */
export const FLAGS = {
  ui_v2: true, staff_ui_v2: true, cart: true, parent_dashboard: true, behavior_tracking: true,
  content_protection: true, block_devtools: false, landing_new_year_promo: false,
  registration_track_school: true, registration_track_ig: true, registration_track_adult: true,
}

/** Flags off (`run.mjs --ui v1`): the redesign as every existing client runs today, everything else as above. */
export const FLAGS_V1 = { ...FLAGS, ui_v2: false, staff_ui_v2: false }

/** A course with its units (course detail: lecture and exam pages read it for the breadcrumb and side list). */
const courseDetail = (id) => ({
  ...course(id, id === 2 ? 'Fixture Course B' : 'Fixture Course A'),
  modules: [1, 2, 3].map((n) => ({
    id: id * 10 + n, title: `Fixture unit ${n}`, description: '', image: null, order: n,
    lecture_count: 3 + n, document_count: 1, assessment_count: 1,
  })),
})

/** A lecture whose video is a silent fixture file served by run.mjs (MEDIA): no real media, never played. */
const lecture = (id) => ({
  id, title: `Fixture lesson ${id}: the present perfect`, thumbnail: null, video_url: '', video_file: null,
  description: 'Fixture lecture description. When to use the tense, how to build it, and how it differs from the past.',
  duration: 18, duration_seconds: 1080, order: id,
  video: { source: 'EXTERNAL', provider: 'OTHER', external_id: '', url: '/fixture-media/silence.wav' },
  progress: lectureProgress(),
})
/** The student's progress on a lecture (courses/progress.py progress_payload; §24 completed_by / can_unmark). */
const lectureProgress = (extra = {}) => ({
  watched_seconds: 240, watched_pct: 22.2, last_position_seconds: 240, completed: false, completed_at: null,
  completed_by: null, can_unmark: false, ...extra,
})
/** Course 1's tree around lecture 7 (mark lesson done, §24): lesson 5 done, lesson 6 opened, lecture 7 current. */
const doneTree = (completed = [5]) => ({ course_id: 1, has_access: true, opened_lecture_ids: [5, 6, 7], completed_lecture_ids: completed, items: [
  { ...treeItem(1, 'module', 11, 'Fixture unit 1'), children: [
    { ...treeItem(11, 'lecture', 5, 'Fixture lesson 5: the past simple'), item: { id: 5, title: 'Fixture lesson 5: the past simple', duration_seconds: 840 } },
    { ...treeItem(12, 'lecture', 6, 'Fixture lesson 6: irregular verbs'), item: { id: 6, title: 'Fixture lesson 6: irregular verbs', duration_seconds: 960 } },
    { ...treeItem(13, 'lecture', 7, 'Fixture lesson 7: the present perfect'), item: { id: 7, title: 'Fixture lesson 7: the present perfect', duration_seconds: 1080 } },
    { ...treeItem(14, 'lecture', 8, 'Fixture lesson 8: since and for'), item: { id: 8, title: 'Fixture lesson 8: since and for', duration_seconds: 720 } },
    treeItem(15, 'document', 22, 'Fixture worksheet'),
    { ...treeItem(16, 'assessment', 23, 'Fixture unit 1 quiz'), item: { id: 23, title: 'Fixture unit 1 quiz', question_count: 10 } },
  ] },
  { ...treeItem(2, 'module', 12, 'Fixture unit 2'), children: [treeItem(21, 'lecture', 9, 'Fixture lesson 9')] },
] })

/**
 * Unit 11 of course 1 as the v2 unit page reads it (the ordered `items`, §18: a hidden item is never in the answer):
 * four lessons, a worksheet, a document with no file, the unit exam and a sub-unit with one lesson.
 */
const unitItemsDetail = () => unit(11, 'Fixture unit 1', {
  description: 'Fixture unit description: the perfect tenses, with practice and a short exam.',
  lecture_count: 4, document_count: 2, assessment_count: 1,
  items: [
    { ...treeItem(11, 'lecture', 5, ''), item: { id: 5, title: 'Fixture lesson 5: the past simple', duration_seconds: 840, duration: 14 } },
    { ...treeItem(12, 'lecture', 6, ''), item: { id: 6, title: 'Fixture lesson 6: irregular verbs', duration_seconds: 960, duration: 16 } },
    { ...treeItem(13, 'lecture', 7, ''), item: { id: 7, title: 'Fixture lesson 7: the present perfect', duration_seconds: 1080, duration: 18 } },
    { ...treeItem(14, 'lecture', 8, ''), item: { id: 8, title: 'Fixture lesson 8: since and for', duration_seconds: 720, duration: 12 } },
    { ...treeItem(15, 'document', 22, ''), item: { id: 22, title: 'Fixture worksheet', file: '/fixture-media/document.svg' } },
    { ...treeItem(16, 'document', 24, ''), item: { id: 24, title: 'Fixture answer key', file: null } },
    { ...treeItem(17, 'assessment', 9, ''), item: { id: 9, title: 'Fixture unit 1 exam', assessment_type: 'EXAM', time_limit: 30, question_count: 5 } },
    { ...treeItem(18, 'module', 111, 'Fixture lesson group'), children: [
      { ...treeItem(181, 'lecture', 10, ''), item: { id: 10, title: 'Fixture lesson 10: practice', duration_seconds: 600, duration: 10 } },
    ] },
  ],
})

const choice = (id, text) => ({ id, text, order: id })
/** An exam as the student sees it before submitting: no correct answers (the backend never sends them). */
const assessment = (id) => ({
  id, title: 'Fixture unit 1 exam', description: 'Fixture exam description.', assessment_type: 'EXAM', time_limit: 30,
  order: 1, question_count: 5, total_marks: '5.00',
  questions: [
    { id: 501, question_type: 'MCQ', text: 'Fixture question 1: choose the correct form.', image: null, order: 1, max_selections: null, marks: '1.00', expected_time_seconds: null,
      choices: [choice(5011, 'has gone'), choice(5012, 'have went'), choice(5013, 'has went'), choice(5014, 'going')] },
    { id: 502, question_type: 'TRUE_FALSE', text: 'Fixture question 2: the sentence is correct.', image: null, order: 2, max_selections: null, marks: '1.00', expected_time_seconds: null,
      choices: [choice(5021, 'True'), choice(5022, 'False')] },
    { id: 503, question_type: 'MULTI_SELECT', text: 'Fixture question 3: choose every correct answer.', image: null, order: 3, max_selections: 2, marks: '1.00', expected_time_seconds: null,
      choices: [choice(5031, 'since'), choice(5032, 'for'), choice(5033, 'ago')] },
    { id: 504, question_type: 'SHORT_ANSWER', text: 'Fixture question 4: rewrite the sentence.', image: null, order: 4, max_selections: null, marks: '1.00', expected_time_seconds: null, choices: [] },
    { id: 505, question_type: 'MCQ', text: 'Fixture question 5: choose one.', image: null, order: 5, max_selections: null, marks: '1.00', expected_time_seconds: null,
      choices: [choice(5051, 'already'), choice(5052, 'yet')] },
  ],
})

/** Silent 8 kHz 8-bit mono WAV (18 minutes): the lecture player's fake video source. */
function silenceWav(seconds = 1080, rate = 8000) {
  const data = seconds * rate
  const b = Buffer.alloc(44 + data, 0x80)
  b.write('RIFF', 0); b.writeUInt32LE(36 + data, 4); b.write('WAVE', 8); b.write('fmt ', 12)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(data, 40)
  return b
}

/** Non-API files the fixture server answers (path → [content type, () => Buffer]). */
const PHOTO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="280" height="200"><rect width="280" height="200" fill="#cfd8e3"/><circle cx="90" cy="70" r="28" fill="#f2c94c"/><path d="M0 200 L110 90 L180 160 L220 120 L280 200 Z" fill="#6c8aa8"/></svg>'
export const MEDIA = {
  // a question's photo by its address: the student's exam puts the API's address before a link that is not http
  '/fixture-media/question.svg': ['image/svg+xml', () => Buffer.from(PHOTO_SVG)],
  '/fixture-media/silence.wav': ['audio/wav', silenceWav],
  // a 14-second student recording (the Speaking review player must read 0:14, not the 18-minute lecture stand-in)
  '/fixture-media/speaking.wav': ['audio/wav', () => silenceWav(14)],
  // a stand-in scan for the staff Students screens' document thumbnails (no real document)
  '/fixture-media/document.svg': ['image/svg+xml', () => Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#e9edf2"/>' +
    '<rect x="24" y="28" width="150" height="14" rx="4" fill="#b8c2cf"/><rect x="24" y="56" width="272" height="10" rx="4" fill="#cdd5df"/>' +
    '<rect x="24" y="76" width="240" height="10" rx="4" fill="#cdd5df"/><rect x="24" y="96" width="256" height="10" rx="4" fill="#cdd5df"/></svg>')],
}

/**
 * Account page profile (made up). The keys and labels are the ones the server sends (backend accounts/views.py,
 * PROFILE_FIELDS; the label is the model's Arabic verbose_name in every language): the screen labels known keys
 * in the UI language (frontend pages/dashboard/accountDetails.ts).
 */
const accountProfile = {
  phone_number: '01000000001', user_type: 'STUDENT', student_type: 'SCHOOL', date_joined: NOW, full_name: 'Fixture Student',
  is_approved: true, children: [], details: [
    { key: 'first_name', label: 'الاسم الأول', value: 'Fixture' },
    { key: 'academic_grade', label: 'الصف الدراسي', value: 'Fixture grade 3' },
    { key: 'school_name', label: 'اسم المدرسة', value: 'Fixture School' },
    { key: 'governorate', label: 'المحافظة', value: 'Fixture governorate' },
    { key: 'father_phone', label: 'رقم هاتف الأب', value: '01000000002' },
  ],
}
const parentMe = { ...me, id: 5, phone_number: '01000000002', display_name: 'Fixture Parent', user_type: 'PARENT', student_type: null, is_approved: null }
const answer = (id, ok) => ({
  id, text: `Fixture question ${id}: choose the correct form.`, type: 'MCQ', marks: '1.00', marks_awarded: ok ? '1.00' : '0.00',
  selected_ids: [ok ? 1 : 2], text_answer: '', correct_ids: [1], is_correct: ok,
  choices: [{ id: 1, text: 'has gone' }, { id: 2, text: 'have went' }],
})
const parentAttempt = (id, type, pct, extra = {}) => ({
  id, type, title: type === 'EXAM' ? 'Fixture unit 1 exam' : `Fixture Quiz ${id}`, assessment_id: id, score: Math.round(pct / 20),
  total_scoreable: 5, score_pct: pct, grade_pct: pct, marks_awarded: String(pct / 20), total_marks: '5', duration_seconds: 900,
  submitted_at: NOW, review_status: 'AUTO', pending_count: 0, teacher_feedback: '', reviewed_by: null,
  answers: [answer(1, true), answer(2, pct >= 50)], ...extra,
})
const childAnalytics = (id, name) => ({
  student: { id, name, phone: `0100000000${id}`, grade: 'Fixture grade 3', school: 'Fixture School', governorate: 'Fixture governorate', is_approved: true },
  last_login: NOW, total_sessions: 24, avg_session_duration_minutes: 18, total_watch_time_minutes: 340, lectures_watched: 14,
  lectures_total: 22, lectures_not_watched: 8, lessons_completed: 8, courses_count: 2,
  course_progress: [progress(1, 'Fixture Course A', 9, 12), progress(2, 'Fixture Course B', 5, 10)],
  assessment_scores: [parentAttempt(71, 'EXAM', 85), parentAttempt(72, 'QUIZ', 64, { review_status: 'PENDING', pending_count: 1 }), parentAttempt(73, 'QUIZ', 40)],
  weekly_activity: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d, i) => ({ date: `2026-01-${String(9 + i).padStart(2, '0')}`, day_ar: d, sessions: [2, 0, 3, 1, 4, 2, 1][i], page_views: [6, 0, 9, 3, 12, 5, 2][i] })),
  activity_by_hour: Array.from({ length: 24 }, (_, h) => ({ hour: h, event_count: h >= 16 && h <= 22 ? (h - 15) * 3 : h >= 8 && h <= 11 ? 4 : 0 })),
  most_active_hour: 21,
  results_overview: { total_attempts: 3, avg_pct: 63, best_pct: 85, pending_reviews: 1, graded_by_teacher: 0, trend: [], mistakes: [],
    strengths: [{ topic: 'Fixture topic: tenses', questions: 10, correct: 9, pct: 90 }], weaknesses: [{ topic: 'Fixture topic: articles', questions: 6, correct: 2, pct: 33 }] },
  teacher_notes: [{ id: 1, body: 'Fixture note: keep practising the irregular verbs.', created_at: NOW, category_name_ar: 'Fixture category', category_name_en: 'Fixture category', author_name: 'Fixture Teacher' }],
})
const choiceItem = (id, extra = {}) => ({ id, name_ar: `Fixture option ${id}`, name_en: `Fixture option ${id}`, is_active: true, order: id, ...extra })
/** Register form dropdowns (made up). */
const registrationChoices = {
  nationalities: [choiceItem(1, { is_local: true }), choiceItem(2)],
  governorates: [choiceItem(1), choiceItem(2)],
  education_systems: [choiceItem(1), choiceItem(2)],
  contact_time_slots: [1, 2].map((id) => ({ id, label_ar: `Fixture slot ${id}`, label_en: `Fixture slot ${id}`, is_active: true, order: id })),
  english_levels: [choiceItem(1), choiceItem(2)],
  student_types: [{ key: 'school', value: 'school' }, { key: 'ig', value: 'ig' }, { key: 'adult', value: 'adult' }],
  weekdays: [{ key: 'sat', value: 'sat' }, { key: 'sun', value: 'sun' }],
}

/** The client config answer with the given flags (run.mjs answers it with FLAGS_V1 in the flags-off run). */
export const clientConfigWith = (flags) => ({
  slug: 'fixture', brand_name: 'Fixture Brand', legal_name: 'Fixture Brand', currency: 'EGP', phone_country: 'EG', flags,
})
const clientConfig = clientConfigWith(FLAGS)
// the signed per-client switch off (PR #288): the "Powered by khatwa" signature is hidden
const khatwaOff = ['GET', /^\/api\/client-config\/$/, { ...clientConfig, powered_by_khatwa: false }]

/**
 * Service paused (backend core.suspension, design P2): /api/status/ says so and the server refuses every other call
 * with 403 `service_suspended`, except what it always answers (client config, sign-in, token refresh, sign-out).
 * The client config keeps the shared answer, so the flags-off run still answers its own flags.
 */
const suspendedRefusal = { detail: 'الخدمة متوقفة مؤقتًا، ولا يمكن تنفيذ هذا الطلب الآن.', code: 'service_suspended' }
const pausedStudentFixtures = [
  ['GET', /^\/api\/status\/$/, { suspended: true }],
  ['GET', /^\/api\/(?!status\/|client-config\/|features\/)/, suspendedRefusal, 403],
  ['POST', /^\/api\/(?!auth\/(login|logout|token\/refresh)\/)/, suspendedRefusal, 403],
]

export const STUDENT = [
  ['GET', /^\/api\/status\/$/, { suspended: false }], // service paused: no (pausedStudentFixtures)
  ['GET', /^\/api\/auth\/profile\/$/, accountProfile],
  ['GET', /^\/api\/parent\/dashboard\/$/, { students: [childAnalytics(3, 'Fixture Child One'), childAnalytics(4, 'Fixture Child Two')] }],
  ['GET', /^\/api\/settings\/registration-choices\/$/, registrationChoices],
  ['POST', /^\/api\/auth\/token\/refresh\/$/, { access: 'fixture-access', refresh: 'fixture-refresh' }],
  ['GET', /^\/api\/auth\/me\/$/, me],
  ['GET', /^\/api\/client-config\/$/, clientConfig],
  ['GET', /^\/api\/features\/$/, ['exams', 'interactive_questions', 'lecture_chapters', 'lecture_studio', 'online_sales', 'student_tracking']],
  ['GET', /^\/api\/tracking\/protection\/$/, { enabled: true, download_tool: false, detected_at: null }],
  ['GET', /^\/api\/payments\/cart\/$/, { id: 1, items: [], total: '0.00', item_count: 0, updated_at: NOW }],
  ['GET', /^\/api\/courses\/$/, { count: 3, next: null, previous: null, results: [
    course(1, 'Fixture Course A'), course(2, 'Fixture Course B'), course(3, 'Fixture Course C', { is_enrolled: false, has_access: false }),
  ] }],
  // course page (before the generic course detail): course 1's units and root items, and a locked course 3
  ['GET', /^\/api\/courses\/1\/modules\/$/, [
    unit(11, 'Fixture unit 1', { children: [unit(111, 'Fixture lesson group')] }), unit(12, 'Fixture unit 2'), unit(13, 'Fixture unit 3'),
  ]],
  ['GET', /^\/api\/courses\/1\/tree\/$/, { course_id: 1, has_access: true, items: [
    treeItem(1, 'module', 11, 'Fixture unit 1'), treeItem(2, 'lecture', 21, 'Fixture lecture at the root'),
    treeItem(3, 'document', 22, 'Fixture document'), treeItem(4, 'assessment', 23, 'Fixture final quiz'),
  ] }],
  ['GET', /^\/api\/courses\/3\/$/, {
    ...course(3, 'Fixture Course C', { is_enrolled: false, has_access: false }),
    modules: [1, 2, 3].map((n) => unit(30 + n, `Fixture unit ${n}`)),
  }],
  ['GET', /^\/api\/courses\/(\d+)\/$/, (m) => courseDetail(Number(m[1]))],
  ['GET', /^\/api\/courses\/\d+\/lectures\/(\d+)\/$/, (m) => lecture(Number(m[1]))],
  ['GET', /^\/api\/courses\/\d+\/lectures\/\d+\/chapters\/$/, [
    { id: 1, title: 'Fixture chapter: introduction', start_seconds: 0 },
    { id: 2, title: 'Fixture chapter: the rule', start_seconds: 220 },
    { id: 3, title: 'Fixture chapter: practice', start_seconds: 690 },
  ]],
  ['GET', /^\/api\/courses\/\d+\/lectures\/\d+\/checkpoints\/$/, [
    { id: 1, at_seconds: 400, on_wrong: 'retry', completed: false, attempts: 0,
      question: { id: 1, question_type: 'MCQ', text: 'Fixture in-video question', image: null, max_selections: null,
        choices: [choice(1, 'Fixture choice 1'), choice(2, 'Fixture choice 2')] } },
  ]],
  ['GET', /^\/api\/courses\/\d+\/assessments\/(\d+)\/$/, (m) => assessment(Number(m[1]))],
  // exam start (SEC-3, StartAssessmentView): the server's start time, the deadline (time limit + the default
  // 60 s grace, as courses/grading.py deadline()) and the time limit; 201 on a first start
  ['POST', /^\/api\/courses\/\d+\/assessments\/(\d+)\/start\/$/, (m) => {
    const time_limit = assessment(Number(m[1])).time_limit
    const started = new Date(clockNow())
    const deadline = time_limit ? new Date(started.getTime() + (time_limit * 60 + 60) * 1000).toISOString() : null
    return { started_at: started.toISOString(), deadline, time_limit }
  }, 201],
  ['GET', /^\/api\/students\/me\/overview\/$/, {
    courses_current: 2, courses_completed: 0, lectures_watched: 9, lectures_total: 24, completion_pct: 37.5,
    this_week: [1, 0, 2, 1, 0, 0, 0], last_week: [0, 1, 1, 0, 2, 0, 1],
    courses: [progress(1, 'Fixture Course A', 7, 12), progress(2, 'Fixture Course B', 2, 12)],
    pending_reviews: 1, latest_results: [result(1, 'Fixture Quiz 1', 85, 'REVIEWED'), result(2, 'Fixture Quiz 2', 55, 'PENDING')],
    shared_notes: 0, lessons_completed: 5,
  }],
  // results page: page 1 carries the overview; one attempt's detail; the shared notes; interactive questions
  ['GET', /^\/api\/students\/me\/results\/$/, {
    count: 4, next: null, previous: null, total_pages: 1, results: [
      { ...result(1, 'Fixture Quiz 1', 85, 'REVIEWED'), teacher_feedback: 'Fixture teacher feedback: good use of the tense.', reviewed_by: 'Fixture Teacher' },
      { ...result(2, 'Fixture Unit 1 Exam', 55, 'PENDING'), type: 'EXAM' },
      result(3, 'Fixture Quiz 3 with a much longer title to check how the row wraps on a phone', 40, 'AUTO'),
      result(4, 'Fixture Quiz 4', 100, 'AUTO'),
    ],
    overview: {
      total_attempts: 4, avg_pct: 70, best_pct: 100, pending_reviews: 1, graded_by_teacher: 1, trend: [], mistakes: [],
      strengths: [{ topic: 'Fixture topic: tenses', questions: 8, correct: 7, pct: 87.5 }, { topic: 'Fixture topic: reading', questions: 5, correct: 4, pct: 80 }],
      weaknesses: [{ topic: 'Fixture topic: articles', questions: 6, correct: 2, pct: 33.3 }],
    },
  }],
  ['GET', /^\/api\/students\/me\/results\/(\d+)\/$/, (m) => ({
    ...result(Number(m[1]), 'Fixture Quiz 1', 85, 'REVIEWED'), teacher_feedback: 'Fixture teacher feedback: good use of the tense.',
    reviewed_by: 'Fixture Teacher', summary: { marks_awarded: '17', total_marks: '20', pending_count: 0, pct: 85 },
    records: [
      { id: 1, text: 'Fixture question 1: choose the correct form.', type: 'MCQ', marks: '1', marks_awarded: '1', selected_ids: [1],
        text_answer: '', correct_ids: [1], is_correct: true, choices: [{ id: 1, text: 'has gone' }, { id: 2, text: 'have went' }] },
      { id: 2, text: 'Fixture question 2: the sentence is correct.', type: 'TRUE_FALSE', marks: '1', marks_awarded: '0', selected_ids: [3],
        text_answer: '', correct_ids: [4], is_correct: false, choices: [{ id: 3, text: 'True' }, { id: 4, text: 'False' }] },
      { id: 3, text: 'Fixture question 3: rewrite the sentence.', type: 'SHORT_ANSWER', marks: '2', marks_awarded: '1', selected_ids: [],
        text_answer: 'Fixture written answer.', correct_ids: [], is_correct: null, outcome: 'partial', choices: [],
        feedback: 'Fixture comment on this answer.' },
    ],
  })],
  ['GET', /^\/api\/students\/me\/notes\/$/, { count: 1, next: null, previous: null, results: [
    { id: 1, body: 'Fixture note: review the unit 1 vocabulary before the next exam.', created_at: NOW,
      category_name_ar: 'Fixture category', category_name_en: 'Fixture category', author_name: 'Fixture Teacher' },
  ] }],
  ['GET', /^\/api\/interactive\/me\/results\/$/, {
    summary: { checkpoints: 3, completed: 2, first_try_correct: 1, attempts: 4, pending_review: 0 },
    lectures: [{ lecture_id: 7, lecture_title: 'Fixture lesson 7: the present perfect', course_id: 1, course_title: 'Fixture Course A', items: [
      { checkpoint_id: 1, at_seconds: 400, on_wrong: 'retry', question_text: 'Fixture in-video question 1', question_type: 'MCQ', completed: true,
        first_try_correct: true, pending_review: false, attempts: [{ attempt_number: 1, is_correct: true, created_at: NOW }] },
      { checkpoint_id: 2, at_seconds: 690, on_wrong: 'continue', question_text: 'Fixture in-video question 2', question_type: 'MCQ', completed: true,
        first_try_correct: false, pending_review: false, attempts: [{ attempt_number: 1, is_correct: false, created_at: NOW }] },
    ] }],
  }],
]

const staffUser = {
  id: 2, phone_number: '01000000002', display_name: 'Fixture Teacher', user_type: 'ADMIN', is_active: true, date_joined: NOW,
}

// The studio preview plays the silent WAV of MEDIA (served by the fixture server), like a video, with no network.
const studioLecture = {
  id: 4, title: 'Fixture lecture 4', description: 'Fixture lecture description.', video_provider: 'UPLOAD',
  has_video: true, preview: { kind: 'file', src: '/fixture-media/silence.wav' }, can_edit: true, out_of_range: { chapters: 0, checkpoints: 0 },
  published: false, metadata_status: 'READY', hls_status: 'READY', duration_seconds: 1085, renditions: [360, 720], video_source: 'UPLOAD',
}
// A made-up question photo (a plain drawn picture as a data: url, allowed by the apps' img-src; no network).
const PHOTO = `data:image/svg+xml;utf8,${encodeURIComponent(PHOTO_SVG)}`
const PHOTO_ALT = 'A yellow sun above two grey mountains'
const checkpoint = (id, at, text, choices, extra = {}) => ({
  id, at_seconds: at, on_wrong: 'retry', is_active: true, past_end: false, attempts: 3,
  feedback_correct: 'Fixture feedback when correct.', feedback_wrong: 'Fixture feedback when wrong.',
  question: { id: 100 + id, question_type: 'MCQ', text, max_selections: null, image_url: id === 2 ? PHOTO : null, image_alt: id === 2 ? PHOTO_ALT : '',
    choices: choices.map((c, i) => ({ id: id * 10 + i, text: c, order: i, is_correct: i === 2 })) },
  ...extra,
})

// Staff fixtures: a teacher who may build courses and open the studio (made-up account).
const staffMe = {
  id: 2, full_name: 'Fixture Teacher', is_superuser: false, can_manage_staff: false, roles: ['Teacher'],
  permissions: [
    'courses.view_course', 'courses.change_course', 'courses.publish_course', 'courses.view_contentplacement', 'courses.change_contentplacement',
    'courses.view_coursemodule', 'courses.view_lecture', 'courses.change_lecture', 'courses.view_document',
    'courses.view_assessment', 'courses.view_question', 'courses.change_question', 'payments.view_enrollment', 'payments.add_enrollment',
    'payments.delete_enrollment',
  ],
}

const staffCourse = {
  id: 3, title: 'Fixture Course A', description: 'Fixture course description.', thumbnail: null, price: '300.00',
  is_active: true, is_for_all_systems: true, education_systems: [], english_level: null, order: 1, created_at: NOW,
  updated_at: NOW, module_count: 3, enrollment_count: 2, audiences: [],
}

const node = (placement, kind, id, title, extra = {}, children = []) => ({
  placement_id: placement, kind, order: placement, item: { id, title, is_active: true, ...extra }, children,
})
const treeLecture = (placement, id, title, duration) => node(placement, 'lecture', id, title, { video_source: 'UPLOAD', video_provider: 'LOCAL', duration })

const courseTree = {
  course_id: 3,
  items: [
    node(1, 'module', 11, 'Fixture unit 1', {}, [
      treeLecture(11, 101, 'Fixture lesson 1', 12),
      treeLecture(12, 102, 'Fixture lesson 2', 15),
      node(13, 'document', 201, 'Fixture unit 1 handout', { content_type: 'application/pdf' }),
      treeLecture(14, 103, 'Fixture lesson 3', 18),
      node(15, 'assessment', 301, 'Fixture unit 1 exam', { assessment_type: 'EXAM', question_count: 20, total_marks: '20.00' }),
    ]),
    node(2, 'module', 12, 'Fixture unit 2', {}, [
      treeLecture(21, 104, 'Fixture lesson 4', 14),
      { ...treeLecture(22, 105, 'Fixture lesson 5', 16), item: { id: 105, title: 'Fixture lesson 5', is_active: false, video_source: 'EXTERNAL', duration: 16 } },
    ]),
    node(3, 'module', 13, 'Fixture unit 3', {}, []),
    treeLecture(4, 106, 'Fixture welcome lesson', 5),
  ],
}

// Staff home (the overview endpoint): what it answers an owner, every block. Times are relative to the run so
// the feed reads "minutes ago"; the trend is the 14 completed days before the run.
const ago = (minutes) => new Date(clockNow() - minutes * 60_000).toISOString()
const ahead = (days) => new Date(clockNow() + days * 86_400_000).toISOString()
const day = (back) => new Date(clockNow() - back * 86_400_000).toISOString().slice(0, 10)
const staffOverview = {
  attention: {
    pending_students: {
      count: 12,
      items: [1, 2, 3].map((n) => ({ user_id: 40 + n, name: `Fixture Applicant ${n}`, track: 'SCHOOL', since: ago(2900 - n) })),
    },
    pending_grading: {
      count: 4, oldest_days: 2,
      items: [1, 2].map((n) => ({ attempt_id: 70 + n, user_id: 50 + n, title: 'Fixture unit 1 exam', name: `Fixture Student ${n}`, since: ago(3000 - n) })),
    },
    // the same two sets as the orders summary below: 9 awaiting activation, 3 of them proofs to review (the badge)
    pending_orders: { count: 9, amount: 3150, oldest: ago(1500), with_proof: 3 },
    at_risk: { count: 27, items: [1, 2, 3].map((n) => ({ user_id: 60 + n, name: `Fixture Learner ${n}`, reasons: ['inactive'] })) },
    violations: { count: 0, download_attempts: 0, students: 0 },
  },
  today: { active_students: 248, online_now: 19, lectures_started: 131, exam_submissions: 48, new_students: 12, revenue_month: 15600, paid_orders_month: 312 },
  trend: [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((back, i) => ({ date: day(back), active_students: [180, 196, 172, 210, 224, 205, 160, 188, 231, 240, 219, 252, 236, 244][i] })),
  feed: [
    { type: 'registered', at: ago(2), user_id: 41, name: 'Fixture Applicant 1' },
    { type: 'order_pending', at: ago(15), user_id: 52, name: 'Fixture Student 2', amount: 150, reference: 'FIX-0001' },
    { type: 'exam_submitted', at: ago(42), user_id: 51, name: 'Fixture Student 1', title: 'Fixture unit 1 exam', pct: 85, attempt_id: 71, pending: true },
    { type: 'order_paid', at: ago(95), user_id: 53, name: 'Fixture Student 3', amount: 300, reference: 'FIX-0002' },
    { type: 'screenshot_attempt', at: ago(130), user_id: 61, name: 'Fixture Learner 1' },
    { type: 'screenshot_attempt', at: ago(131), user_id: 61, name: 'Fixture Learner 1' },
    { type: 'exam_submitted', at: ago(300), user_id: 54, name: 'Fixture Student 4', title: 'Fixture Quiz 1', pct: 64, attempt_id: 69, pending: false },
  ],
}
// The same answer with the newer blocks (design fix plan PR 13): KPI tiles, lecture views per day, completion.
const kpiSeries = (from, step) => Array.from({ length: 14 }, (_, i) => from + ((i * step) % 7))
const staffOverviewBoard = {
  ...staffOverview,
  kpis: {
    active_students: { value: 248, previous: 231, series: kpiSeries(160, 3) },
    new_students: { value: 41, previous: 36, series: kpiSeries(2, 2) },
    paid_orders_month: { value: 312, previous: 290, series: kpiSeries(14, 3) },
    revenue_month: { value: 15600, previous: 16080, series: kpiSeries(600, 5) },
  },
  lecture_views: [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((back, i) => ({ date: day(back - 1), views: [42, 51, 38, 60, 64, 57, 33, 49, 70, 72, 61, 80, 74, 39][i] })),
  completion: [
    { course_id: 101, title: 'Fixture Course A', students: 140, completion_pct: 68 },
    { course_id: 102, title: 'Fixture Course B', students: 37, completion_pct: 22 },
  ],
}
// An owner account for the staff home (every area); the default staff fixture is a teacher.
const staffOwner = { ...staffMe, id: 3, full_name: 'Fixture Owner', is_superuser: true, can_manage_staff: true, roles: ['Owner'] }
// GET /api/dashboard/search/ (§23a): every section, as for an owner; a term under 2 characters → empty sections
const dashboardSearch = (url) => {
  const q = (url.searchParams.get('q') ?? '').trim()
  if (q.length < 2) return { q, students: { count: 0, items: [] }, courses: { count: 0, items: [] }, orders: { count: 0, items: [] } }
  return {
    q,
    students: { count: 12, items: [
      { id: 21, profile_id: 201, track: 'SCHOOL', title: 'Fixture Student One', subtitle: '01000000011', path: '/students/21/profile' },
      { id: 22, profile_id: 202, track: 'IG', title: 'Fixture Student Two', subtitle: '01000000012', path: '/students/22/profile' },
      { id: 23, profile_id: 203, track: 'ADULT', title: 'Fixture Student Three', subtitle: '01000000013', path: '/students/23/profile' },
    ] },
    courses: { count: 2, items: [
      { id: 3, title: 'Fixture Course A', subtitle: null, is_active: true, enrollment_count: 40, path: '/courses/3' },
      { id: 4, title: 'Fixture Course B', subtitle: null, is_active: false, enrollment_count: 9, path: '/courses/4' },
    ] },
    orders: { count: 1, items: [
      { id: 7, title: 'FIX-0007', subtitle: 'Fixture Buyer · 01000000014', status: 'PENDING', status_display: 'Fixture pending',
        total_amount: 450, created_at: NOW, path: '/orders' },
    ] },
  }
}

// Staff Students screens (wave 4 G1): a list in every status, the IG / adult queue, one student's profile.
const fixtureStudent = (id, status, over = {}) => ({
  id, user: 50 + id, full_name: `Fixture Student ${id}`, first_name: 'Fixture', second_name: 'Second', third_name: 'Third', last_name: `Student ${id}`,
  age: 16, gender: id % 2 ? 'M' : 'F', phone_number: `010000000${String(id).padStart(2, '0')}`, personal_phone: `010000000${String(id).padStart(2, '0')}`,
  father_phone: '01000000091', mother_phone: '01000000092', email: null, guardian_occupation: 'Fixture occupation', academic_grade: String((id % 3) + 1),
  school_name: 'Fixture School', education_system: 1, education_system_name: 'Fixture system', nationality: 1, nationality_name: 'Fixture nationality',
  governorate: 1, governorate_name: 'Fixture governorate', preferred_contact_day: 'sun', preferred_contact_time: 1, contact_time_label: 'Fixture evening',
  birth_certificate: '/fixture-media/document.svg', national_id_card: '/fixture-media/document.svg', residence_permit: null, original_nationality_doc: null,
  passport_copy: null, is_approved: status === 'approved', approved_at: status === 'approved' ? ago(9000) : null, created_at: ago(1440 * id),
  is_active: true, is_suspended: status === 'suspended', suspended_at: status === 'suspended' ? ago(2000) : null,
  suspension_reason: status === 'suspended' ? 'Fixture reason' : '', status, ...over,
})
const fixtureStudents = [
  fixtureStudent(1, 'pending'), fixtureStudent(2, 'pending'), fixtureStudent(3, 'approved'), fixtureStudent(4, 'approved'),
  fixtureStudent(5, 'approved', { full_name: 'Fixture Student 5 with a much longer name than the others' }), fixtureStudent(6, 'suspended'),
  fixtureStudent(7, 'approved'), fixtureStudent(8, 'pending'),
]
/**
 * One page of a staff table that holds `total` rows on the server (demo feedback G): the page asked for, the made-up
 * rows as its rows, and a count past one page so the screenshots show the pager ("page 1 of 3").
 */
const serverPage = (results, url, total = results.length) => {
  const count = Math.max(total, results.length)
  const page = Number(url?.searchParams.get('page')) || 1
  return { count, next: count > page * 20 ? `?page=${page + 1}` : null, previous: page > 1 ? `?page=${page - 1}` : null,
    page, total_pages: Math.max(1, Math.ceil(count / 20)), results }
}

// the list answers the status filter it is asked for, like the server; unfiltered it is three pages long
const staffStudentsList = (_m, url) => {
  const status = url.searchParams.get('status')
  const results = fixtureStudents.filter((s) => !status || s.status === status)
  return serverPage(results, url, status ? results.length : 47)
}
const staffPendingTracks = { count: 2, next: null, previous: null, page: 1, results: [
  { track: 'IG', id: 31, name: 'Fixture IG Applicant', phone: '01000000031', created_at: ago(600) },
  { track: 'ADULT', id: 32, name: 'Fixture Adult Applicant', phone: '01000000032', created_at: ago(1600) },
] }
const fixtureProfile = {
  user_id: 53, status: 'approved', suspension_reason: '', profile_id: 3, track: 'SCHOOL', name: 'Fixture Student 3',
  actions: { approve: false, reject: false, suspend: true, unsuspend: false, reset_password: true, logout_all: true, grant_course: true, revoke_course: true },
  grantable_courses: [{ id: 4, title: 'Fixture Course B', price: '200.00' }],
  account: { phone_number: '01000000003', is_active: true, is_suspended: false, date_joined: ago(1440 * 90), last_login: ago(180) },
  personal: { full_name: 'Fixture Student 3', age: 16, gender: 'Male', nationality: 'Fixture nationality', governorate: 'Fixture governorate',
    academic_grade: '2nd secondary', school_name: 'Fixture School', education_system: 'Fixture system', is_approved: true,
    approved_at: ago(1440 * 88), registered_at: ago(1440 * 90) },
  contact: { personal_phone: '01000000003', father_phone: '01000000091', mother_phone: '01000000092', email: 'fixture@example.test',
    guardian_occupation: 'Fixture occupation', preferred_contact_day: 'Sunday', preferred_contact_time: 'Fixture evening' },
  parents: [{ relation: 'Father', phone: '01000000091', last_login: ago(4000) }],
  enrollments: [{ course_id: 3, title: 'Fixture Course A', source: 'PURCHASE', since: ago(1440 * 60) }],
  permissions: { contact: true, exams: true, activity: true, notes: true, add_note: true, grade: true, manage_all_notes: true },
  progress: { courses: [{ course_id: 3, title: 'Fixture Course A', lectures_watched: 14, total_lectures: 22, completion_pct: 64 }],
    lectures_watched: 14, lectures_total: 22, total_watch_time_minutes: 412 },
  activity: {
    last_login: ago(180), total_sessions: 46, avg_session_duration_minutes: 27,
    weekly_activity: [6, 5, 4, 3, 2, 1, 0].map((back, i) => ({ date: day(back), sessions: [2, 0, 3, 1, 4, 2, 1][i], page_views: [14, 0, 21, 6, 30, 12, 8][i] })),
    activity_by_hour: [], most_active_hour: 19, active_days_30: 18,
    recent_sessions: [
      { started_at: ago(180), ended_at: ago(140), page_views: 12, total_idle_seconds: 240, duration_minutes: 40 },
      { started_at: ago(1600), ended_at: ago(1580), page_views: 6, total_idle_seconds: 60, duration_minutes: 20 },
    ],
  },
  exams: {
    history: [
      { id: 81, assessment_title: 'Fixture Quiz 1', submitted_at: ago(1440 * 20), score: 7, total_scoreable: 10, total_marks: null, marks_awarded: null, final_marks: null, grade_pct: 70, review_status: 'AUTO' },
      { id: 82, assessment_title: 'Fixture unit 1 exam', submitted_at: ago(1440 * 9), score: 0, total_scoreable: 0, total_marks: '20.00', marks_awarded: '17.00', final_marks: '17.00', grade_pct: 85, review_status: 'REVIEWED' },
      { id: 83, assessment_title: 'Fixture unit 2 exam', submitted_at: ago(1440 * 2), score: 0, total_scoreable: 0, total_marks: '20.00', marks_awarded: '9.00', final_marks: null, grade_pct: 45, review_status: 'PENDING' },
    ],
    total_attempts: 3, pending_reviews: 1, avg_pct: 66.7, best_pct: 85, worst_pct: 45,
    trend: [[81, 'Fixture Quiz 1', 20, 70], [82, 'Fixture unit 1 exam', 9, 85], [83, 'Fixture unit 2 exam', 2, 45]]
      .map(([attempt_id, title, back, pct]) => ({ attempt_id, title, submitted_at: ago(1440 * back), pct })),
    by_topic: [{ topic: 'Fixture grammar', pct: 82, questions: 11 }, { topic: 'Fixture vocabulary', pct: 48, questions: 9 }],
    by_question_type: [{ type: 'MCQ', pct: 76, questions: 16 }, { type: 'SHORT_ANSWER', pct: 40, questions: 4 }],
    by_assessment_type: [],
    weaknesses: [{ topic: 'Fixture vocabulary', pct: 48, questions: 9 }],
    strengths: [{ topic: 'Fixture grammar', pct: 82, questions: 11 }],
    mistakes: [{ attempt_id: 83, assessment_title: 'Fixture unit 2 exam', submitted_at: ago(1440 * 2), question_id: 5, question: 'Fixture question: choose the right form.',
      type: 'MCQ', topic: 'Fixture vocabulary', student_answer: 'Fixture answer B', correct_answer: 'Fixture answer A', marks: '2', marks_awarded: '0', outcome: 'wrong', feedback: 'Fixture teacher comment.' }],
  },
  notes_count: 2,
  note_categories: [{ id: 1, name_ar: 'عام', name_en: 'General' }, { id: 2, name_ar: 'سلوك', name_en: 'Behaviour' }],
  overview: { courses: 1, completion_pct: 64, avg_exam_pct: 66.7, exams_taken: 3, pending_reviews: 1, active_days_30: 18, last_login: ago(180) },
}
const studentFixtures = [
  ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
  ['GET', /^\/api\/dashboard\/students\/$/, staffStudentsList],
  ['GET', /^\/api\/dashboard\/pending-students\/$/, staffPendingTracks],
  ['GET', /^\/api\/dashboard\/student-profiles\/\d+\/$/, fixtureProfile],
  ['GET', /^\/api\/dashboard\/student-notes\/$/, { count: 2, next: null, previous: null, page: 1, results: [
    { id: 1, student: 53, category: 1, category_name_ar: 'عام', category_name_en: 'General', body: 'Fixture note: doing well, keep the pace.', visible_to_family: true, author: 3, author_name: 'Fixture Owner', created_at: ago(3000), updated_at: ago(3000), can_edit: true },
    { id: 2, student: 53, category: 2, category_name_ar: 'سلوك', category_name_en: 'Behaviour', body: 'Fixture note for staff only.', visible_to_family: false, author: 2, author_name: 'Fixture Teacher', created_at: ago(9000), updated_at: ago(8000), can_edit: false },
  ] }],
]

/** Staff & permissions and settings (wave 4 G5, made up): staff users, roles, the permission catalog, lookup rows. */
const staffMember = (id, name, over = {}) => ({
  id, full_name: name, phone_number: `010000001${String(id).padStart(2, '0')}`, is_staff: true, is_superuser: false, is_active: true,
  date_joined: ago(1440 * 200), last_login: ago(60 * id), roles: ['Teacher'], direct_permissions: [], effective_permission_count: null, ...over,
})
const staffMembers = [
  staffMember(3, 'Fixture Owner', { is_superuser: true, roles: [], last_login: ago(5) }),
  staffMember(4, 'Fixture Teacher A', { direct_permissions: ['payments.view_order'] }),
  staffMember(5, 'Fixture Teacher B', { roles: ['Teacher', 'Fixture Reviewers'] }),
  staffMember(6, 'Fixture Sales', { roles: ['Sales'], last_login: null }),
  staffMember(7, 'Fixture Affairs', { roles: ['Student Affairs'], is_active: false }),
  staffMember(8, '', { roles: [] }),
]
const perm = (app, model, action, name) => ({ code: `${app}.${action}_${model}`, action, name })
const model = (app, key, label, label_en, extra = []) => ({
  model: key, label, label_en,
  permissions: [...['view', 'add', 'change', 'delete'].map((a) => perm(app, key, a, `Can ${a} ${label_en.toLowerCase()}`)), ...extra],
})
const permissionCatalog = [
  { app: 'courses', label: 'Fixture courses', models: [
    model('courses', 'course', 'Fixture course', 'Course', [{ code: 'courses.publish_course', action: 'custom', name: 'Can publish course' }]),
    model('courses', 'lecture', 'Fixture lecture', 'Lecture'),
    model('courses', 'question', 'Fixture question', 'Question'),
  ] },
  { app: 'payments', label: 'Fixture payments', models: [model('payments', 'order', 'Fixture order', 'Order')] },
  { app: 'students', label: 'Fixture students', models: [model('students', 'generalsecondarystudent', 'Fixture student', 'Student')] },
]
const fixtureRole = (id, name, permissions, over = {}) => ({ id, name, permissions, is_builtin: true, user_count: 0, users: [], ...over })
const staffRoles = [
  fixtureRole(1, 'Administrator', permissionCatalog.flatMap((a) => a.models.flatMap((m) => m.permissions.map((p) => p.code)))),
  fixtureRole(2, 'Teacher', ['courses.view_course', 'courses.view_lecture', 'courses.change_lecture', 'courses.view_question'], {
    user_count: 2, users: [{ id: 4, phone_number: '01000000104', full_name: 'Fixture Teacher A' }, { id: 5, phone_number: '01000000105', full_name: 'Fixture Teacher B' }],
  }),
  fixtureRole(3, 'Sales', ['payments.view_order', 'payments.change_order'], { user_count: 1, users: [{ id: 6, phone_number: '01000000106', full_name: 'Fixture Sales' }] }),
  fixtureRole(4, 'Student Affairs', ['students.view_generalsecondarystudent', 'students.change_generalsecondarystudent'], {
    user_count: 1, users: [{ id: 7, phone_number: '01000000107', full_name: 'Fixture Affairs' }],
  }),
  fixtureRole(5, 'Fixture Reviewers', ['courses.view_question', 'courses.change_question', 'courses.view_course'], {
    is_builtin: false, user_count: 1, users: [{ id: 5, phone_number: '01000000105', full_name: 'Fixture Teacher B' }],
  }),
]
const paged = (results, extra = {}) => ({ count: results.length, next: null, previous: null, page: 1, results, ...extra })
const staffFixtures = [
  ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
  ['GET', /^\/api\/dashboard\/staff\/$/, paged(staffMembers, { superusers: 1 })],
  ['GET', /^\/api\/dashboard\/roles\/$/, (_m, url) => (url.searchParams.get('page') ? paged(staffRoles) : staffRoles)],
  ['GET', /^\/api\/dashboard\/permissions\/$/, permissionCatalog],
]
const lookupRow = (id, ar, en, over = {}) => ({ id, name_ar: ar, name_en: en, is_active: true, order: id, ...over })
const settingsFixtures = [
  ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
  ['GET', /^\/api\/dashboard\/settings\/question-topics\/$/, paged([
    { id: 1, name: 'Fixture grammar', name_ar: 'قواعد', is_active: true, order: 1, usage_count: 42 },
    { id: 2, name: 'Fixture vocabulary', name_ar: 'مفردات', is_active: true, order: 2, usage_count: 17 },
    { id: 3, name: 'Fixture reading', name_ar: 'قراءة', is_active: true, order: 3, usage_count: 0 },
    { id: 4, name: 'Fixture old topic', name_ar: '', is_active: false, order: 4, usage_count: 3 },
  ])],
  ['GET', /^\/api\/dashboard\/settings\/governorates\/$/, paged([
    lookupRow(1, 'محافظة تجريبية ١', 'Fixture governorate 1'), lookupRow(2, 'محافظة تجريبية ٢', 'Fixture governorate 2'),
    lookupRow(3, 'محافظة تجريبية ٣', 'Fixture governorate 3', { is_active: false }),
  ])],
]

/** Staff orders (made up): a review queue, paid and cancelled orders, and the summary. */
const PROOF_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="#eeeeee"/>'
  + '<rect x="30" y="40" width="240" height="24" fill="#bbbbbb"/><rect x="30" y="90" width="180" height="14" fill="#cccccc"/>'
  + '<rect x="30" y="120" width="200" height="14" fill="#cccccc"/><rect x="30" y="300" width="120" height="40" fill="#999999"/></svg>')
const staffOrder = (id, extra = {}) => ({
  id, reference: `FX-${1000 + id}`, user: 200 + id, user_phone: `0100000${String(1000 + id).slice(-4)}`, user_name: `Fixture Buyer ${id}`,
  status: 'PENDING', status_display: 'Pending', payment_method: 'INSTAPAY', payment_method_display: 'InstaPay',
  total_amount: id % 2 ? '450.00' : '300.00', created_at: NOW, paid_at: null,
  items: [{ id: id * 10, course: 3, title: 'Fixture course: grammar', price: '300.00' },
    ...(id % 2 ? [{ id: id * 10 + 1, course: 4, title: 'Fixture course: vocabulary', price: '150.00' }] : [])],
  proof_status: 'SUBMITTED', proof_url: PROOF_IMG, proof_is_pdf: false, proof_uploaded_at: NOW,
  payment_reference: `TX${400000 + id}`, proof_note: id === 1 ? 'Fixture note from the student' : '', proof_rejection_reason: '',
  reviewed_by_name: null, reviewed_at: null, ...extra,
})
const ordersQueue = [1, 2, 3].map((n) => staffOrder(n, n === 3 ? { proof_is_pdf: true } : {}))
const ordersAll = [
  ...ordersQueue,
  staffOrder(4, { status: 'PAID', status_display: 'Paid', proof_status: 'ACCEPTED', paid_at: NOW, reviewed_by_name: 'Fixture Owner', reviewed_at: NOW }),
  staffOrder(5, { status: 'PENDING', proof_status: 'REJECTED', proof_rejection_reason: 'Fixture: the amount does not match', reviewed_by_name: 'Fixture Owner' }),
  staffOrder(6, { status: 'CANCELLED', status_display: 'Cancelled', proof_status: 'NONE', proof_url: null, proof_uploaded_at: null, payment_reference: '' }),
]
const ordersSummary = { total: 42, by_status: { PENDING: 9, PAID: 30, CANCELLED: 3 }, revenue: 12600, proofs_to_review: 3 }
const ordersPage = (results) => ({ count: results.length, next: null, previous: null, page: 1, results })

/** Content library rows (made up), one list per kind. */
const libBase = (id, title, extra = {}) => ({
  id, title, description: '', is_active: true, usage_count: (id % 4) + 1, can_edit: true, created_by_phone: '01000000002',
  updated_at: NOW, ...extra,
})
/** Where the first library lecture is used (the "used in" dialog): a course root, a hidden shared unit in two courses
 * (one not published), and a unit in no course that this person may not remove it from. */
const ref = (id, title, is_active = true) => ({ id, title, is_active })
const libraryUsages = {
  id: 1, kind: 'lecture', title: 'Fixture lesson 1: the present perfect', is_active: true, count: 3, results: [
    { placement_id: 101, course: ref(3, 'Fixture Course C'), unit: null, courses: [ref(3, 'Fixture Course C')],
      path: ['Fixture Course C'], hidden: false, hidden_by: null, can_remove: true },
    { placement_id: 102, course: null, unit: ref(11, 'Fixture unit 1', false), courses: [ref(3, 'Fixture Course C'), ref(4, 'Fixture Course D', false)],
      path: ['Fixture Course C', 'Fixture unit 1'], hidden: true, hidden_by: 'unit', can_remove: true },
    { placement_id: 103, course: null, unit: ref(12, 'Fixture unit 2'), courses: [],
      path: ['Fixture unit 2'], hidden: false, hidden_by: null, can_remove: false },
  ],
}
const libraryLists = {
  lectures: [1, 2, 3, 4, 5, 6].map((n) => libBase(n, `Fixture lesson ${n}: the present perfect`, {
    video_source: n % 3 === 0 ? 'EXTERNAL' : 'UPLOAD', video_provider: n % 3 === 0 ? 'YOUTUBE' : '', video_url: '', video_file_url: null,
    duration: 18, duration_seconds: 1080, metadata_status: 'DONE', ...(n === 1 ? { usage_count: 3 } : {}), ...(n === 5 ? { is_active: false } : {}), ...(n === 6 ? { can_edit: false } : {}),
  })),
  modules: [1, 2, 3].map((n) => libBase(10 + n, `Fixture unit ${n}`, { image_url: null, child_count: 4 })),
  documents: [1, 2].map((n) => libBase(20 + n, `Fixture worksheet ${n}`, { file_url: null, file_size: 120000, content_type: 'application/pdf' })),
  assessments: [1, 2, 3].map((n) => libBase(30 + n, n === 3 ? 'Fixture unit 1 exam' : `Fixture Quiz ${n}`, {
    assessment_type: n === 3 ? 'EXAM' : 'QUIZ', time_limit: 30, reveal_answers: 'AFTER_SUBMIT', question_count: 10, total_marks: '20.00', attempt_count: 12,
    ...(n === 3 ? { results_detail: 'AFTER_DATE', results_detail_at: ahead(3), results_released_at: null, details_hidden: true } : {}),
  })),
}

// Question bank and assessment editor (wave 4): every question type, a question that needs fixing, a long one,
// one the role may not edit, and one in Arabic; made-up text only.
const bankQuestion = (id, type, text, extra = {}) => ({
  id, question_type: type, text, image_url: null, topic: 1, topic_name: 'Fixture topic 1', difficulty: 'MEDIUM',
  default_marks: '1.00', expected_time_seconds: 60, max_selections: null, is_active: true, issues: [], usage_count: 1, can_edit: true,
  choices: type === 'SHORT_ANSWER' ? [] : type === 'TRUE_FALSE'
    ? [{ id: id * 10, text: 'صح', is_correct: true, order: 0 }, { id: id * 10 + 1, text: 'خطأ', is_correct: false, order: 1 }]
    : [0, 1, 2, 3].map((i) => ({ id: id * 10 + i, text: `Fixture choice ${i + 1}`, is_correct: i === 1, order: i })),
  ...extra,
})
// A refused question photo (the server's own message): the multipart PATCH of `image` alone answers 400, the
// JSON save before it answers as usual. Used by the photo error screens.
const isUpload = (req) => String(req.headers['content-type'] ?? '').startsWith('multipart/')
const PHOTO_REFUSED = { image: ['الملف ليس صورة صالحة.'] }
const photoRefusal = (question) => ['PATCH', /^\/api\/dashboard\/library\/questions\/\d+\/$/, (_m, _u, req) => (isUpload(req) ? PHOTO_REFUSED : question), (req) => (isUpload(req) ? 400 : 200)]
// the page script: pick a made-up file in the photo field, then press the editor's save
const pickPhotoAndSave = (open, formSelector) => `async () => {
  const wait = async (f) => { for (let i = 0; i < 60; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 100)) } return null }
  ${open}
  const input = await wait(() => document.querySelector('[data-testid="question-image-input"]'))
  const canvas = document.createElement('canvas'); canvas.width = 280; canvas.height = 200
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#cfd8e3'; ctx.fillRect(0, 0, 280, 200); ctx.fillStyle = '#6c8aa8'; ctx.fillRect(0, 120, 280, 80)
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'))
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'lesson-photo.png', { type: 'image/png' }))
  input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }))
  await new Promise((r) => setTimeout(r, 300))
  const save = [...document.querySelectorAll('${formSelector} button')].find((b) => b.textContent.includes('Save question') || b.textContent.includes('حفظ السؤال'))
  save.click()
}`

const bankQuestions = [
  bankQuestion(1, 'MCQ', 'Fixture question: choose the correct form of the verb.', { usage_count: 3, image_url: PHOTO, image_alt: PHOTO_ALT }),
  bankQuestion(2, 'MULTI_SELECT', 'Fixture question: select every sentence in the past tense.', { difficulty: 'HARD', default_marks: '2.00', max_selections: 2 }),
  bankQuestion(3, 'TRUE_FALSE', 'Fixture question: the sentence is correct.', { difficulty: 'EASY', topic: null, topic_name: null }),
  bankQuestion(4, 'SHORT_ANSWER', 'Fixture question: write two sentences about your weekend.', { default_marks: '5.00', usage_count: 0 }),
  bankQuestion(5, 'MCQ', 'Fixture question with a long text that wraps onto a second line in the table, to show how a long question reads next to its type, difficulty and marks.', { issues: ['Fixture issue: no correct choice.'] }),
  bankQuestion(6, 'MCQ', 'سؤال تجريبي: اختر الإجابة الصحيحة.', { topic: 2, topic_name: 'موضوع تجريبي', can_edit: false }),
]
const bankTopics = [{ id: 1, name: 'Fixture topic 1', name_ar: 'موضوع تجريبي 1', is_active: true }, { id: 2, name: 'Fixture topic 2', name_ar: 'موضوع تجريبي', is_active: true }]
const bankLink = (id, q, marks) => ({ id, question: q.id, question_text: q.text, question_type: q.question_type, default_marks: q.default_marks, marks, order: id, issues: q.issues })
const libraryAssessment = {
  id: 9, title: 'Fixture unit 1 exam', description: '', is_active: true, usage_count: 1, can_edit: true, created_by_phone: null, updated_at: NOW,
  assessment_type: 'EXAM', time_limit: 30, reveal_answers: 'AFTER_SUBMIT', question_count: 4, total_marks: '10.00', attempt_count: 12,
  questions: [bankLink(1, bankQuestions[0], '2.00'), bankLink(2, bankQuestions[1], '2.00'), bankLink(3, bankQuestions[3], '5.00'), bankLink(4, bankQuestions[4], '1.00')],
}
const bankPage = (results) => ({ count: results.length, next: null, previous: null, results })

/** Student follow-up (made up): sessions and events, the fields the screen shows. */
const behaviorPage = (results) => ({ count: results.length, next: null, previous: null, page: 1, results })
const behaviorSessions = [
  { id: 1, user: 41, session_id: 'fx-1', started_at: NOW, ended_at: null, total_idle_seconds: 35, page_views: 14, user_name: 'Fixture Student One', user_phone: '01000000041' },
  { id: 2, user: 42, session_id: 'fx-2', started_at: NOW, ended_at: NOW, total_idle_seconds: 240, page_views: 6, user_name: 'طالب تجريبي', user_phone: '01000000042' },
  { id: 3, user: 43, session_id: 'fx-3', started_at: NOW, ended_at: NOW, total_idle_seconds: 900, page_views: 3, user_name: null, user_phone: '01000000043' },
]
const behaviorEvent = (id, user, name, type, page, metadata = {}) => ({
  id, user, user_name: name, user_phone: `010000000${user}`, session_key: `fx-${user}`, event_type: type, page, metadata, timestamp: NOW,
})
const behaviorEvents = [
  behaviorEvent(1, 41, 'Fixture Student One', 'video_play', '/courses/3/lectures/1', { lecture_id: 1, position: 0 }),
  behaviorEvent(2, 41, 'Fixture Student One', 'video_seek', '/courses/3/lectures/1', { lecture_id: 1, position: 312, from: 120, to: 312 }),
  behaviorEvent(3, 42, 'طالب تجريبي', 'copy_text', '/courses/3/lectures/2', { lecture_id: 2, selected: 'Fixture selected sentence' }),
  behaviorEvent(4, 42, 'طالب تجريبي', 'tab_blur', '/courses/3/lectures/2', { lecture_id: 2 }),
  behaviorEvent(5, 43, null, 'quiz_submit', '/courses/3/quiz/10'),
  behaviorEvent(6, 41, 'Fixture Student One', 'idle_end', '/courses/3', { idle_duration: 185 }),
  behaviorEvent(7, 43, null, 'devtools_open', '/courses/4/lectures/7', { lecture_id: 7 }),
]

/** Staff reports (made up): every report tab, with values that show each chart and table. */
const reportDays = Array.from({ length: 30 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 0, 15 - 29 + i)).toISOString().slice(0, 10)
  const wave = Math.round(6 * Math.sin(i / 3))
  return { date: d, active_students: 30 + wave + (i % 5), lectures_started: 18 + wave + (i % 4), watch_minutes: 420 + wave * 20 + i * 3, exam_submissions: 4 + (i % 6) }
})
const reportKpi = (value, previous) => ({ value, previous, change_pct: previous ? Math.round(((value - previous) / previous) * 1000) / 10 : null })
const reportOverview = {
  days: 30, course: null, series: reportDays,
  kpis: {
    active_students: reportKpi(41, 35), new_students: reportKpi(9, 12), lectures_started: reportKpi(612, 540), watch_hours: reportKpi(233.5, 210),
    exam_submissions: reportKpi(148, 150), avg_grade: reportKpi(71.4, 68.9), pending_grading: reportKpi(6, 4), violations: reportKpi(12, 18),
  },
  heatmap: [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) => Array.from({ length: 24 }, (_, hour) => ({
    weekday, hour, count: hour < 8 ? 0 : Math.max(0, Math.round(10 * Math.sin(((hour - 8) / 15) * Math.PI)) + (weekday % 3)),
  }))),
}
const reportAtRisk = {
  count: 4, next: null, previous: null, page: 1,
  summary: { inactive: 3, low_grade: 2, low_completion: 2, violations: 1 },
  thresholds: { inactive_days: 7, low_grade: 50, low_completion: 30, completion_grace_days: 14, violations: 3 },
  results: [
    { user_id: 31, name: 'Fixture Student One', phone: '01000000031', reasons: ['inactive', 'low_completion'], last_active: NOW, days_inactive: 12, avg_grade: 58, exams: 3, completion_pct: 18.5, courses: 1, violations: 0, download_attempts: 0 },
    { user_id: 32, name: 'Fixture Student Two', phone: '01000000032', reasons: ['low_grade'], last_active: NOW, days_inactive: 0, avg_grade: 41, exams: 5, completion_pct: 64, courses: 2, violations: 0, download_attempts: 0 },
    { user_id: 33, name: 'طالب تجريبي', phone: '01000000033', reasons: ['inactive', 'low_grade', 'violations'], last_active: null, days_inactive: null, avg_grade: 35, exams: 1, completion_pct: null, courses: 1, violations: 4, download_attempts: 2 },
    { user_id: 34, name: 'Fixture Student Four', phone: null, reasons: ['inactive', 'low_completion'], last_active: NOW, days_inactive: 9, avg_grade: null, exams: 0, completion_pct: 5, courses: 1, violations: 0, download_attempts: 0 },
  ],
}
const reportCourses = { days: 30, results: [
  { course_id: 3, title: 'Fixture course: grammar', is_active: true, lectures: 12, enrolled: 48, active_learners: 31, avg_completion: 57.3, finished: 9, lectures_started: 402, watch_hours: 151.2, exam_submissions: 96, avg_grade: 72.1 },
  { course_id: 4, title: 'Fixture course: vocabulary', is_active: true, lectures: 8, enrolled: 22, active_learners: 12, avg_completion: 38.9, finished: 2, lectures_started: 150, watch_hours: 61.4, exam_submissions: 40, avg_grade: 64.5 },
  { course_id: 5, title: 'Fixture course: archived', is_active: false, lectures: 4, enrolled: 5, active_learners: 0, avg_completion: null, finished: 0, lectures_started: 0, watch_hours: 0, exam_submissions: 0, avg_grade: null },
] }
const reportLectures = (id) => ({
  course_id: id, title: reportCourses.results.find((c) => c.course_id === id)?.title ?? 'Fixture course', enrolled: 48,
  results: [46, 41, 38, 30, 29, 27, 19, 17, 15, 14, 12, 10].map((students, i) => ({
    position: i + 1, lecture_id: 100 + i, title: `Fixture lesson ${i + 1}`, module: i < 6 ? 'Fixture unit 1' : 'Fixture unit 2', students,
    reach_pct: Math.round((students / 48) * 1000) / 10, opens: students + 5, opened_in_period: students - 2, completed_video: Math.max(0, students - 6),
    avg_watch_minutes: 12 + (i % 4),
  })),
})
const reportExams = {
  days: 30, assessment: null, pass_mark: 50, totals: { attempts: 148, students: 39, avg_grade: 71.4, pending: 6 },
  results: [
    { assessment_id: 9, title: 'Fixture unit 1 exam', type: 'EXAM', attempts: 61, students: 35, avg_grade: 68.2, pass_rate: 82.0, avg_minutes: 24.5, pending: 4 },
    { assessment_id: 10, title: 'Fixture Quiz 1', type: 'QUIZ', attempts: 87, students: 39, avg_grade: 76.9, pass_rate: 91.5, avg_minutes: 8.2, pending: 0 },
  ],
  distribution: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90].map((from, i) => ({ range: `${from}–${from + 9}`, from, count: [1, 2, 3, 6, 9, 17, 26, 34, 29, 21][i] })),
  hardest_questions: [
    { question_id: 1, text: 'Fixture question: choose the correct form of the verb.', type: 'MCQ', topic: 'Fixture topic 1', answered: 61, correct_pct: 34, score_pct: 34 },
    { question_id: 2, text: 'Fixture question: select every sentence in the past tense.', type: 'MULTI_SELECT', topic: null, answered: 58, correct_pct: 41, score_pct: 47.5 },
    { question_id: 4, text: 'Fixture question: write two sentences about your weekend.', type: 'SHORT_ANSWER', topic: 'Fixture topic 2', answered: 40, correct_pct: 50, score_pct: 55 },
  ],
}
const reportTypes = ['copy_text', 'right_click', 'devtools_open', 'download_tool_detected', 'screenshot_attempt', 'adblock_detected']
const reportIntegrity = {
  count: 3, next: null, previous: null, page: 1, days: 30, types: reportTypes,
  by_type: { copy_text: 14, right_click: 9, devtools_open: 3, download_tool_detected: 2, screenshot_attempt: 4, adblock_detected: 1 },
  daily: reportDays.map((d, i) => ({ date: d.date, ...Object.fromEntries(reportTypes.map((k, j) => [k, (i + j) % 7 === 0 ? 2 : (i * (j + 1)) % 9 === 0 ? 1 : 0])) })),
  results: [
    { user_id: 33, name: 'طالب تجريبي', phone: '01000000033', total: 11, by_type: { copy_text: 6, right_click: 3, download_tool_detected: 2 }, last_at: NOW },
    { user_id: 35, name: 'Fixture Student Five', phone: '01000000035', total: 6, by_type: { screenshot_attempt: 4, devtools_open: 2 }, last_at: NOW },
    { user_id: 36, name: 'Fixture Student Six', phone: null, total: 3, by_type: { copy_text: 2, adblock_detected: 1 }, last_at: NOW },
  ],
}

// Exams, grading and exam management (wave 4): made-up students, attempts and assessments only.
const reviewStudent = (n, pending, avg) => ({
  user_id: 50 + n, name: `Fixture Student ${n}`, phone: `0100000000${n}`, track: 'SCHOOL', grade: String((n % 3) + 1),
  attempts_count: 2 + n, pending_count: pending, last_submitted_at: ago(60 * n), avg_pct: avg,
})
const reviewStudents = [reviewStudent(1, 2, 85), reviewStudent(2, 1, 64.5), reviewStudent(3, 0, 42), reviewStudent(4, 0, null)]
const attemptSummary = (id, title, status, pct, extra = {}) => ({
  id, user: 51, assessment: 9, assessment_title: title, assessment_type: 'EXAM', course: 3, course_title: 'Fixture Course A',
  score: 3, total_scoreable: 4, score_pct: 75, marks_awarded: '6', gradable_marks: '8', total_marks: '10', final_marks: null,
  final_pct: null, grade_pct: pct, review_status: status, pending_count: status === 'PENDING' ? 1 : 0, duration_seconds: 1520,
  submitted_at: ago(40 + id), reviewed_at: null, reviewed_by_name: null, submitted_late: false, ...extra,
})
const attemptSummaries = [
  attemptSummary(72, 'Fixture unit 2 quiz', 'PENDING', 50),
  attemptSummary(71, 'Fixture unit 1 exam', 'PENDING', 60, { submitted_late: true }),
  attemptSummary(70, 'Fixture Quiz 1', 'REVIEWED', 90, { reviewed_at: ago(600), reviewed_by_name: 'Fixture Teacher' }),
  attemptSummary(69, 'Fixture Quiz 2', 'AUTO', 45),
]
const reviewAnswer = (id, type, text, extra = {}) => ({
  id, text, type, marks: '2', marks_awarded: '2', auto_marks_awarded: '2', teacher_marks: null, selected_ids: [], correct_ids: [],
  text_answer: '', is_correct: true, choices: [], feedback: '', needs_review: false, outcome: 'correct', ...extra,
})
const fixtureChoices = (base) => [0, 1, 2, 3].map((i) => ({ id: base + i, text: `Fixture choice ${i + 1}` }))
const attemptDetail = {
  ...attemptSummary(71, 'Fixture unit 1 exam', 'PENDING', 60, { submitted_late: true }),
  student: { user_id: 51, name: 'Fixture Student 1', track: 'SCHOOL', phone: '01000000001' },
  teacher_feedback: '',
  summary: { marks_awarded: '6', total_marks: '10', pending_count: 1, pct: 60 },
  can_grade: true,
  records: [
    reviewAnswer(1, 'MCQ', 'Fixture question: choose the correct form of the verb.', { choices: fixtureChoices(10), selected_ids: [11], correct_ids: [11] }),
    reviewAnswer(2, 'MULTI_SELECT', 'Fixture question: select every sentence in the past tense.', {
      choices: fixtureChoices(20), selected_ids: [20, 22], correct_ids: [20, 21], marks_awarded: '1', auto_marks_awarded: '1', is_correct: false, outcome: 'partial',
    }),
    reviewAnswer(3, 'TRUE_FALSE', 'Fixture question: the sentence is correct.', {
      choices: [{ id: 30, text: 'صح' }, { id: 31, text: 'خطأ' }], selected_ids: [30], correct_ids: [31], marks_awarded: '0', auto_marks_awarded: '0', is_correct: false, outcome: 'wrong',
      teacher_marks: '0', feedback: 'Fixture comment: read the sentence again.',
    }),
    reviewAnswer(4, 'SHORT_ANSWER', 'Fixture question: write two sentences about your weekend.', {
      marks: '4', marks_awarded: '0', auto_marks_awarded: null, is_correct: null, needs_review: true, outcome: 'pending',
      text_answer: 'Fixture answer: I visited my family. We had lunch together and played in the garden.',
    }),
  ],
}
const staffAssessment = (id, title, type, extra = {}) => ({
  id, module: 11, module_title: 'Fixture unit 1', course_title: 'Fixture Course A', title, description: '', assessment_type: type,
  time_limit: type === 'EXAM' ? 30 : null, order: 0, is_active: true, question_count: 4, ...extra,
})
const staffAssessments = [
  staffAssessment(9, 'Fixture unit 1 exam', 'EXAM'),
  staffAssessment(10, 'Fixture Quiz 1', 'QUIZ', { question_count: 6 }),
  staffAssessment(11, 'Fixture Quiz 2', 'QUIZ', { is_active: false, question_count: 0 }),
  staffAssessment(12, 'Fixture final exam with a longer title that wraps in the table', 'EXAM', { time_limit: 90, question_count: 25, course_title: 'Fixture Course B', module_title: 'Fixture unit 3' }),
]
const staffQuestion = (id, type, text, choices) => ({
  id, assessment: 9, question_type: type, text, image: null, order: id, max_selections: null,
  choices: choices.map((c, i) => ({ id: id * 10 + i, question: id, text: c, is_correct: i === 1, order: i })),
})
const staffQuestions = [
  staffQuestion(1, 'MCQ', 'Fixture question: choose the correct form of the verb.', ['Fixture choice 1', 'Fixture choice 2', 'Fixture choice 3']),
  staffQuestion(2, 'TRUE_FALSE', 'Fixture question: the sentence is correct.', []),
  staffQuestion(3, 'SHORT_ANSWER', 'Fixture question: write two sentences about your weekend.', []),
]

/**
 * Service paused (backend core.suspension, design P2): features-state says so, with the client's support WhatsApp
 * group link (a made-up code that passes the allow-list, never a real group) or without one.
 */
const featuresState = { state: 'valid', days_left: 20, suspended: false, support_whatsapp_url: null }
const pausedState = (link) => [['GET', /^\/api\/dashboard\/features-state\/$/, { ...featuresState, suspended: true, support_whatsapp_url: link }]]
const FIXTURE_SUPPORT_LINK = 'https://chat.whatsapp.com/FixtureGroupCode0000000'

/**
 * AI Speaking Reviewer (ai_speaking, off by default: only these screens list the feature). Made-up numbers; the
 * pool, packs and prices follow the contract's shapes (wt/AI_SPEAKING_LMS_CONTRACT.md).
 */
const SPEAKING_ON = [
  ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
  ['GET', /^\/api\/features\/$/, ['ai_speaking', 'exams', 'interactive_questions', 'lecture_chapters', 'lecture_studio', 'online_sales', 'student_tracking']],
]
// the REAL shapes of backend/speaking (views.py, services.py): minutes may be null, lists are paged or {results}
const speakingStudent = (id, name, used, limit) => ({ user_id: id, name, used_minutes: used, limit_minutes: limit, remaining_minutes: Math.max(0, limit - used) })
const SPEAKING_API = [
  ['GET', /^\/api\/dashboard\/speaking\/settings\/$/, { default_student_minutes: 20, show_usage_page: true, out_of_minutes_policy: 'remove_from_total' }],
  ['GET', /^\/api\/dashboard\/speaking\/pool\/$/, { limit_minutes: 20000, used_minutes: 7420, remaining_minutes: 12580, resets_on: '2027-01-14' }],
  ['GET', /^\/api\/dashboard\/speaking\/students\/$/, {
    count: 4, page: 1, total_pages: 1,
    results: [speakingStudent(61, 'Fixture Student A', 20, 20), speakingStudent(62, 'Fixture Student B', 20, 20), speakingStudent(63, 'Fixture Student C', 30, 30), speakingStudent(64, 'Fixture Student D', 6, 20)],
  }],
  ['GET', /^\/api\/dashboard\/speaking\/extra-requests\/$/, { results: [{ id: '0b9d6e2a', ms: 300000000, status: 'pending', note: '', cycle_start: null, created_at: '2026-12-20T10:00:00Z', decided_at: null }] }],
  ['GET', /^\/api\/dashboard\/speaking\/packs\/$/, { results: [{ id: 'p1000', minutes: 1000, price_usd: '30.00' }, { id: 'p5000', minutes: 5000, price_usd: '150.00' }] }],
  ['GET', /^\/api\/dashboard\/speaking\/locales\/$/, { default: 'en-US', results: [
    ['en-US', 'English (US)', 'English (United States)'], ['en-GB', 'English (UK)', 'English (United Kingdom)'], ['fr-FR', 'Français', 'French (France)'],
    ['de-DE', 'Deutsch', 'German (Germany)'], ['es-ES', 'Español', 'Spanish (Spain)'], ['ar-EG', 'العربية (مصر)', 'Arabic (Egypt)'],
  ].map(([code, native_name, label]) => ({ code, native_name, label })) }],
  ['GET', /^\/api\/dashboard\/speaking\/packs\/$/, { results: [{ minutes: 1000, price_usd: 30 }, { minutes: 5000, price_usd: 150 }] }],
]
// the review as the board shows it: attempt 2 of 3 viewed, the student out of minutes (policy "teacher decides").
// reference_text, duration_seconds, max_attempts, attempts, minutes_used_seconds, minutes_ran_out and the per-word
// explanation are NOT sent by backend/speaking yet: they are fixture-only until the backend adds them.
const speakingAttemptWith = (over = {}) => ({
  ...attemptDetail,
  records: [attemptDetail.records[0], reviewAnswer(5, 'SPEAKING', 'Fixture question: read this sentence aloud.', {
    marks: '10', marks_awarded: '8', auto_marks_awarded: '8', needs_review: false, outcome: 'partial', feedback: 'اللهجة واضحة. الدقة المفروض 4.',
    // enrich_records (staff review): status, attempt_no, points, max_points, evaluation, audio_url, transcript, word_errors, override_points
    speaking: {
      recording_id: 31, status: 'ready', attempt_no: 2,
      audio_url: '/fixture-media/speaking.wav', duration_seconds: 14, transcript: 'I would like to book a tabel for two, pleas',
      reference_text: 'I would like to book a table for two, please.',
      word_errors: [
        { word: 'table', type: 'mispronounced', index: 6, explanation: 'اتسمعت "تابل". صوت الـ a قصير.' },
        { word: 'please', type: 'incomplete', index: 9, explanation: 'النهاية اتقطعت.' },
      ],
      evaluation: 'قراءتك واضحة وسرعتك مناسبة. حاول تنطق كلمة table بشكل أوضح، وركّز على آخر كلمة please. كمّل كده، إنت قريب جدّا.',
      points: { accuracy: '3.00', fluency: '2.00', completeness: '3.00' }, max_points: { accuracy: '4.00', fluency: '3.00', completeness: '3.00' },
      override_points: { accuracy: '4.00', fluency: '2.00', completeness: '3.00' },
      max_attempts: 3, minutes_used_seconds: 41, policy: 'teacher_decides', minutes_ran_out: true,
      attempts: [{ attempt_no: 1, score: '6', max_score: '10' }, { attempt_no: 2, score: '8', max_score: '10' }],
      ...over,
    },
  }), ...attemptDetail.records.slice(1, 4)],
})
const speakingAttempt = speakingAttemptWith()
const speakingAttemptNoBanner = speakingAttemptWith({ minutes_ran_out: false, policy: 'remove_from_total' })

export const DASHBOARD = [
  ['GET', /^\/api\/dashboard\/features-state\/$/, featuresState],
  ['POST', /^\/api\/auth\/token\/refresh\/$/, { access: 'fixture-access', refresh: 'fixture-refresh' }],
  ['GET', /^\/api\/auth\/me\/$/, staffUser],
  ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffMe],
  ['GET', /^\/api\/client-config\/$/, clientConfig],
  ['GET', /^\/api\/features\/$/, ['exams', 'interactive_questions', 'lecture_chapters', 'lecture_studio', 'online_sales', 'student_tracking']],
  ['GET', /^\/api\/dashboard\/studio\/lectures\/\d+\/$/, studioLecture],
  ['GET', /^\/api\/dashboard\/studio\/lectures\/\d+\/chapters\/$/, [
    { id: 1, title: 'Fixture chapter 1', start_seconds: 0 },
    { id: 2, title: 'Fixture chapter 2', start_seconds: 220 },
    { id: 3, title: 'Fixture chapter 3', start_seconds: 690 },
  ]],
  ['GET', /^\/api\/dashboard\/studio\/lectures\/\d+\/checkpoints\/$/, [
    checkpoint(1, 310, 'Fixture question A', ['Fixture choice 1', 'Fixture choice 2', 'Fixture choice 3', 'Fixture choice 4'], { on_wrong: 'continue', attempts: 0 }),
    checkpoint(2, 462, 'Fixture question B', ['Fixture choice 1', 'Fixture choice 2', 'Fixture choice 3', 'Fixture choice 4']),
    checkpoint(3, 905, 'Fixture question C', ['Fixture choice 1', 'Fixture choice 2', 'Fixture choice 3']),
  ]],
  ['GET', /^\/api\/dashboard\/courses\/3\/$/, staffCourse],
  ['GET', /^\/api\/dashboard\/courses\/3\/tree\/$/, courseTree],
  ['GET', /^\/api\/dashboard\/settings\/(education-systems|english-levels)\/$/, []],
  ['GET', /^\/api\/dashboard\/enrollments\/$/, { count: 0, next: null, previous: null, page: 1, results: [] }],
  ['GET', /^\/api\/dashboard\/overview\/$/, staffOverview],
  ['GET', /^\/api\/dashboard\/search\/$/, (_m, url) => dashboardSearch(url)],
  ['GET', /^\/api\/dashboard\/behavior\/sessions\/$/, behaviorPage(behaviorSessions)],
  ['GET', /^\/api\/dashboard\/behavior\/events\/$/, behaviorPage(behaviorEvents)],
  ['GET', /^\/api\/dashboard\/reports\/overview\/$/, reportOverview],
  ['GET', /^\/api\/dashboard\/reports\/at-risk\/$/, reportAtRisk],
  ['GET', /^\/api\/dashboard\/reports\/courses\/$/, reportCourses],
  ['GET', /^\/api\/dashboard\/reports\/courses\/(\d+)\/lectures\/$/, (m) => reportLectures(Number(m[1]))],
  ['GET', /^\/api\/dashboard\/reports\/exams\/$/, reportExams],
  ['GET', /^\/api\/dashboard\/reports\/integrity\/$/, reportIntegrity],
  ['GET', /^\/api\/dashboard\/orders\/summary\/$/, ordersSummary],
  // `queue` (backend payments/queries.py): to_review = pending with a submitted proof; awaiting_activation = pending.
  // The review queue and the unfiltered list are longer than a page on the server: the screens show the pager.
  ['GET', /^\/api\/dashboard\/orders\/$/, (_m, url) => (
    url.searchParams.get('queue') === 'to_review' || url.searchParams.get('proof') === 'SUBMITTED' ? serverPage(ordersQueue, url, 46)
      : url.searchParams.get('queue') === 'awaiting_activation' ? ordersPage(ordersAll.filter((o) => o.status === 'PENDING'))
        : url.searchParams.get('status') ? ordersPage(ordersAll.filter((o) => o.status === url.searchParams.get('status')))
          : serverPage(ordersAll, url, 63))],
  ['GET', /^\/api\/dashboard\/library\/(lectures|modules|documents|assessments)\/$/, (m, url) =>
    serverPage(libraryLists[m[1]], url, m[1] === 'lectures' ? 58 : 0)],
  ['GET', /^\/api\/dashboard\/library\/(lectures|modules|documents|assessments)\/\d+\/usages\/$/, libraryUsages],
  ['GET', /^\/api\/dashboard\/library\/questions\/$/, (_m, url) => serverPage(bankQuestions, url, 52)],
  ['GET', /^\/api\/dashboard\/library\/topics\/$/, bankTopics],
  ['GET', /^\/api\/dashboard\/library\/assessments\/9\/$/, libraryAssessment],
  ['GET', /^\/api\/dashboard\/exam-review\/students\/$/, { ...bankPage(reviewStudents), page: 1 }],
  // filtered like the server (?status=PENDING|REVIEWED|AUTO|GRADED), so the grading screen's filter tabs show the right rows
  ['GET', /^\/api\/dashboard\/exam-review\/attempts\/$/, (_m, url) => {
    const status = url.searchParams.get('status')
    const rows = attemptSummaries.filter((a) => !status || (status === 'GRADED' ? a.review_status !== 'PENDING' : a.review_status === status))
    return { ...bankPage(rows), page: 1 }
  }],
  ['GET', /^\/api\/dashboard\/exam-review\/attempts\/71\/$/, attemptDetail],
  ['GET', /^\/api\/dashboard\/courses\/$/, [staffCourse, { ...staffCourse, id: 4, title: 'Fixture Course B' }]],
  ['GET', /^\/api\/dashboard\/modules\/$/, [{ id: 11, title: 'Fixture unit 1', parent: null }]],
  ['GET', /^\/api\/dashboard\/assessments\/$/, { ...bankPage(staffAssessments), page: 1 }],
  ['GET', /^\/api\/dashboard\/questions\/$/, staffQuestions],
]

/**
 * Screens to shoot. `ready` is a CSS selector that exists once the screen has rendered; `watermark` runs the
 * position checks of checks.mjs ('lecture' | 'exam'). `before` (optional) brings the screen to the state to shoot:
 * `script` (a function source, run in the page as a user gesture) and the selector that is `ready` after it.
 * `click` (optional) is a selector clicked once ready (after `before`), before the shot.
 * `fixtures` (optional): entries in the same form as STUDENT / DASHBOARD, answered first for that screen only
 * (for example an empty overview for a new student).
 * Lecture screens also run the checks in native fullscreen, the older Safari path and pseudo-fullscreen. Screen
 * PRs add their screens here.
 */
/**
 * One reports tab by its key (the kit's Tabs give each tab the id `<useId>-<key>`), never by its position: the
 * exams and integrity tabs appear only once /api/features/ (and, for integrity, the client config's
 * behavior_tracking flag) has answered (useReportsFilters, fail closed), so while those load the list is shorter
 * and "the fifth tab" does not exist yet.
 */
const reportTab = (key) => `[data-screen="reports-v2"] [role="tab"][id$="-${key}"]`
// The register form's last step (the consent line): pick the IG track (the shortest), fill its one form step with
// made-up values through the inputs' native setters (as typing would), choose the local nationality and press
// "next". `pickTrack` returns the track button of the screen being shot.
const registerConsentScript = (pickTrack) => `async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (find) => {
    for (let i = 0; i < 200; i++) { const el = find(); if (el) return el; await sleep(25) }
    throw new Error('register consent: the step did not render')
  }
  const set = (el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  ;(${pickTrack})().click()
  await until(() => document.querySelector('form input[type="tel"]'))
  document.querySelectorAll('form input[type="text"]').forEach((el, i) => set(el, 'Fixture ' + (i + 1)))
  set(document.querySelector('form input[type="number"]'), '16')
  set(document.querySelector('form input[type="tel"]'), '01000000009')
  document.querySelector('form [role="radio"]').click()
  await sleep(50)
  ;[...document.querySelectorAll('form button')].at(-1).click()
  await until(() => document.querySelector('form [data-consent]'))
}`


// AI Speaking Reviewer (student): the exam with a Speaking question 2, the usage answer, and one recording per state.
// Fixture text only. The feature list gains `ai_speaking` for these screens only, so no other screen shows the entry.
const SPEAKING_FEATURES = ['GET', /^\/api\/features\/$/, ['ai_speaking', 'exams', 'interactive_questions', 'lecture_chapters', 'lecture_studio', 'online_sales', 'student_tracking']]
const speakingExam = (speaking) => {
  const a = assessment(9)
  a.questions = a.questions.map((q) => q.id !== 502 ? q : {
    id: 502, question_type: 'SPEAKING', text: 'Read this sentence aloud', image: null, order: 2, max_selections: null, marks: '10.00', expected_time_seconds: null, choices: [],
    speaking: { reference_text: 'I would like to book a table for two, please.', language: 'en-US', language_name: 'English (US)', max_recording_seconds: 30, max_attempts: 3, attempts_made: 0, criteria_points: { accuracy: '4', fluency: '3', completeness: '3' }, ...speaking },
  })
  return a
}
const speakingUsage = (extra = {}) => ({
  used_minutes: 12, remaining_minutes: 8, allowance_minutes: 20, resets_on: '2027-01-14',
  recent_recordings: [
    { id: 1, question_id: 502, exam_title: 'Ordering at a restaurant', created_at: '2026-12-20T10:00:00Z', status: 'ready', recording_seconds: 14 },
    { id: 2, question_id: 502, exam_title: 'Ordering at a restaurant', created_at: '2026-12-20T09:50:00Z', status: 'ready', recording_seconds: 12 },
    { id: 3, question_id: 502, exam_title: 'Introducing yourself', created_at: '2026-12-18T10:00:00Z', status: 'ready', recording_seconds: 22 },
    { id: 4, question_id: 502, exam_title: 'Asking for directions', created_at: '2026-12-17T10:00:00Z', status: 'ready', recording_seconds: 19 },
  ], ...extra,
})
const speakingRecording = (status) => ({
  // after the sitting's start, which is the real time of the run: the page refuses an older recording
  id: 91, status, attempt_no: 1, recording_seconds: 14, created_at: '2099-01-01T10:00:00Z', attempts_left: 2,
  ...(status !== 'ready' ? {} : {
    points: { accuracy: '3.00', fluency: '2.00', completeness: '3.00' }, total_points: '8.00', max_points: '10.00',
    transcript: 'I would like to book a table for two please', word_errors: [{ word: 'table', issue: 'mispronunciation' }, { word: 'please', issue: 'mispronunciation' }],
    evaluation: 'قراءتك واضحة وسرعتك مناسبة. حاول تنطق كلمة table بشكل أوضح، وركّز على آخر كلمة please. كمّل كده، إنت قريب جدًا.',
  }),
})
/** Start the exam and open question 2 (the Speaking one). */
const OPEN_SPEAKING = `async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const b = [...document.querySelectorAll('[data-ui="v2"] main button')].at(-1); b && b.click()
  for (let i = 0; i < 50 && !document.querySelector('[aria-current="step"]'); i++) await sleep(100)
  document.querySelector('[aria-current="step"]')?.nextElementSibling?.click()
  for (let i = 0; i < 50 && !document.querySelector('[data-speaking-card]'); i++) await sleep(100)
}`
const speakingScreen = (speaking, extra = {}, fixtures = []) => ({
  path: '/courses/1/assessments/9', ready: '[data-ui="v2"] main h1', watermark: 'exam', widths: [1440],
  before: { script: extra.script ?? OPEN_SPEAKING, ready: '[data-speaking-card]' },
  fixtures: [
    ['GET', /^\/api\/courses\/\d+\/assessments\/9\/$/, speakingExam(speaking)],
    ['GET', /^\/api\/students\/me\/speaking-usage\/$/, extra.usage ?? speakingUsage()],
    SPEAKING_FEATURES, ...fixtures,
  ],
})

export const SCREENS = {
  student: {
    home: { path: '/dashboard', ready: '[data-screen="home-v2"] [data-course-card]' },
    // the "Powered by khatwa" signature (owner decision 24 Dec: shows by default, per-client switch): the landing's
    // footer and the dashboard nav's foot with the signed `powered_by_khatwa` switch on (the default) and off (hidden)
    landing: { path: '/', ready: '.khatwa-signature', signedOut: true },
    'landing-khatwa-off': { path: '/', ready: 'footer', signedOut: true, fixtures: [khatwaOff] },
    'home-khatwa-off': { path: '/dashboard', ready: '[data-screen="home-v2"] [data-course-card]', fixtures: [khatwaOff] },
    // a new student: nothing opened, no results, no activity, so no side column (the main column is full width)
    'home-new': {
      path: '/dashboard',
      ready: '[data-screen="home-v2"][data-side="off"] [data-course-card]',
      fixtures: [['GET', /^\/api\/students\/me\/overview\/$/, {
        courses_current: 2, courses_completed: 0, lectures_watched: 0, lectures_total: 0, completion_pct: 0,
        this_week: [0, 0, 0, 0, 0, 0, 0], last_week: [0, 0, 0, 0, 0, 0, 0], courses: [],
        pending_reviews: 0, latest_results: [], shared_notes: 0,
      }]],
    },
    courses: { path: '/courses', ready: '[data-screen="courses-v2"] [data-course-card]' },
    // where the top bar's search lands: /courses already filtered by ?search=
    'courses-search': { path: '/courses?search=Fixture%20Course%20B', ready: '[data-screen="courses-v2"] [data-course-card]' },
    results: { path: '/results', ready: '[data-screen="results-v2"] [data-attempt]' },
    // one attempt opened: the teacher feedback and every answer
    'results-open': {
      path: '/results', ready: '[data-screen="results-v2"] [data-attempt]',
      before: {
        script: `() => document.querySelector('[data-screen="results-v2"] [data-attempt] button')?.click()`,
        ready: '[data-screen="results-v2"] [data-outcome]',
      },
    },
    // a Speaking answer in the results, with the pauses against the teacher's marks (flag pronunciation_reference)
    'results-speaking': {
      path: '/results', ready: '[data-screen="results-v2"] [data-attempt]',
      fixtures: [['GET', /^\/api\/students\/me\/results\/(\d+)\/$/, (m) => ({
        ...result(Number(m[1]), 'Fixture Quiz 1', 85, 'REVIEWED'), teacher_feedback: '', reviewed_by: null,
        summary: { marks_awarded: '7', total_marks: '10', pending_count: 0, pct: 70 },
        records: [{ id: 502, text: 'Read this sentence aloud', type: 'SPEAKING', marks: '10', marks_awarded: '7', selected_ids: [],
          text_answer: '', correct_ids: [], is_correct: null, outcome: 'partial', choices: [],
          speaking: {
            recording_id: 91, points: { accuracy: '3', fluency: '1', completeness: '3' }, max_points: { accuracy: '4', fluency: '3', completeness: '3' },
            reference_text: 'I would like to book a table for two, please.', transcript: 'I would like to book a teble for two please',
            word_errors: [{ word: 'table', index: 6, type: 'Mispronunciation' }],
            evaluation: 'نطقك واضح. ركّز على كلمة table، والوقفة قبل please عشان الجملة تبان طبيعية.',
            pauses: {
              words: ['I', 'would', 'like', 'to', 'book', 'a', 'table', 'for', 'two,', 'please.'],
              marks: [{ after: 2, mark: 'short_pause', ok: true }, { after: 6, mark: 'link', ok: false }, { after: 8, mark: 'long_pause', ok: false }],
            },
          } }],
      })]],
      before: {
        script: `() => document.querySelector('[data-screen="results-v2"] [data-attempt] button')?.click()`,
        ready: '[data-screen="results-v2"] [data-pause-check]',
      },
    },
    // the exam's answer details open later: the grade and the date only (backend courses/results_detail.py)
    'results-hidden': {
      path: '/results', ready: '[data-screen="results-v2"] [data-attempt]',
      fixtures: [['GET', /^\/api\/students\/me\/results\/(\d+)\/$/, (m) => ({
        ...result(Number(m[1]), 'Fixture Quiz 1', 85, 'REVIEWED'), teacher_feedback: '', details_hidden: true, details_open_at: ahead(3), records: [],
        summary: { marks_awarded: '17', total_marks: '20', pending_count: 0, pct: 85 },
      })]],
      before: {
        script: `() => document.querySelector('[data-screen="results-v2"] [data-attempt="2"] button')?.click()`,
        ready: '[data-screen="results-v2"] [data-details-hidden]',
      },
    },
    // a student with no results yet: no average or best tile, empty lists
    'results-empty': {
      path: '/results',
      ready: '[data-screen="results-v2"] h2',
      fixtures: [
        ['GET', /^\/api\/students\/me\/results\/$/, { count: 0, next: null, previous: null, total_pages: 1, results: [], overview: {
          total_attempts: 0, avg_pct: null, best_pct: null, pending_reviews: 0, graded_by_teacher: 0, trend: [], mistakes: [], strengths: [], weaknesses: [],
        } }],
        ['GET', /^\/api\/students\/me\/notes\/$/, { count: 0, next: null, previous: null, results: [] }],
        ['GET', /^\/api\/interactive\/me\/results\/$/, { summary: { checkpoints: 0, completed: 0, first_try_correct: 0, attempts: 0, pending_review: 0 }, lectures: [] }],
      ],
    },
    cart: {
      path: '/cart', ready: '[data-screen="cart-v2"] [data-cart-item]',
      fixtures: [['GET', /^\/api\/payments\/cart\/$/, cartWith(2)]],
    },
    // the shared cart fixture has no items: the empty state
    'cart-empty': { path: '/cart', ready: '[data-screen="cart-v2"] a[href="/courses"]' },
    checkout: {
      path: '/checkout', ready: '[data-screen="checkout-v2"] [data-method]',
      fixtures: [['GET', /^\/api\/payments\/cart\/$/, cartWith(2)]],
    },
    // after "confirm and pay": the confirmation with the payment-proof upload (the fixture answers the checkout)
    'checkout-placed': {
      path: '/checkout', ready: '[data-screen="checkout-v2"] [data-checkout-summary] button',
      fixtures: [
        ['GET', /^\/api\/payments\/cart\/$/, cartWith(2)],
        ['POST', /^\/api\/payments\/checkout\/$/, order(1, 'PENDING', 'NONE')],
        ['GET', /^\/api\/payments\/orders\/1\/$/, order(1, 'PENDING', 'NONE')],
      ],
      before: {
        script: `() => document.querySelector('[data-screen="checkout-v2"] [data-checkout-summary] button')?.click()`,
        ready: '[data-screen="order-placed-v2"] [data-payment-proof]',
      },
    },
    // every order state: unpaid (no proof, proof under review, proof rejected), paid, cancelled
    orders: {
      path: '/orders', ready: '[data-screen="orders-v2"] [data-order]',
      fixtures: [['GET', /^\/api\/payments\/orders\/$/, [
        order(1, 'PENDING', 'NONE'), order(2, 'PENDING', 'SUBMITTED'), order(3, 'PENDING', 'REJECTED'),
        order(4, 'PAID', 'ACCEPTED', { paid_at: NOW }), order(5, 'CANCELLED', 'NONE'),
      ]]],
    },
    'orders-empty': {
      path: '/orders', ready: '[data-screen="orders-v2"] a[href="/courses"]',
      fixtures: [['GET', /^\/api\/payments\/orders\/$/, []]],
    },
    course: { path: '/courses/1', ready: '[data-screen="course-v2"] h1' },
    'course-locked': { path: '/courses/3', ready: '[data-purchase-panel]' },
    lecture: { path: '/courses/1/lectures/7', ready: '[data-ui="v2"] main video', watermark: 'lecture' },
    // mark lesson done (§24): before (the button), after a click (the answer: done by the student, with undo; the
    // outline and the course progress move in place), and a lesson completed by watching (no undo)
    'lecture-done-before': {
      path: '/courses/1/lectures/7', ready: '[data-ui="v2"] main video',
      fixtures: [['GET', /^\/api\/courses\/1\/tree\/$/, doneTree()]],
      before: { script: '() => true', ready: '[data-mark-done="todo"] [data-mark-done-button="mark"]' },
    },
    'lecture-done-after': {
      path: '/courses/1/lectures/7', ready: '[data-mark-done="todo"] [data-mark-done-button="mark"]',
      fixtures: [
        ['GET', /^\/api\/courses\/1\/tree\/$/, doneTree()],
        ['POST', /^\/api\/courses\/1\/lectures\/7\/complete\/$/, lectureProgress({ completed: true, completed_at: NOW, completed_by: 'student', can_unmark: true })],
      ],
      before: {
        script: `() => document.querySelector('[data-mark-done-button="mark"]')?.click()`,
        ready: '[data-mark-done="done"] [data-mark-done-button="undo"]',
      },
    },
    'lecture-done-watched': {
      path: '/courses/1/lectures/7', ready: '[data-mark-done="done"]',
      fixtures: [
        ['GET', /^\/api\/courses\/1\/tree\/$/, doneTree([5, 7])],
        ['GET', /^\/api\/courses\/1\/lectures\/7\/$/, { ...lecture(7), progress: lectureProgress({ watched_seconds: 1000, watched_pct: 92.6, completed: true, completed_at: NOW, completed_by: 'watch' }) }],
      ],
    },
    // the unit page: items in order, lessons 5 and 6 done (§24), a document with no file, a sub-unit
    module: {
      path: '/courses/1/modules/11', ready: '[data-screen="module-v2"] [data-item="lecture"]',
      fixtures: [
        ['GET', /^\/api\/courses\/1\/modules\/11\/$/, unitItemsDetail()],
        ['GET', /^\/api\/courses\/1\/tree\/$/, doneTree([5, 6])],
      ],
    },
    // a unit of a course the student has no licence for: the server answers 403, the locked state
    'module-locked': {
      path: '/courses/3/modules/31', ready: '[data-screen="module-v2"] [data-module-locked]',
      fixtures: [['GET', /^\/api\/courses\/3\/modules\/31\/$/, { detail: 'Fixture: buy the course first.' }, 403]],
    },
    'exam-start': { path: '/courses/1/assessments/9', ready: '[data-ui="v2"] main h1', watermark: 'exam' },
    exam: {
      path: '/courses/1/assessments/9',
      ready: '[data-ui="v2"] main h1',
      watermark: 'exam',
      // in-exam state: press the start button (the last button of the start card)
      before: {
        script: `() => { const b = [...document.querySelectorAll('[data-ui="v2"] main button')].at(-1); b && b.click() }`,
        ready: '[data-ui="v2"] main [aria-current="step"]',
      },
    },
    // a question with a photo (and its description as the alt text): in the exam, and asked inside the video
    'exam-question-photo': {
      path: '/courses/1/assessments/9', ready: '[data-ui="v2"] main h1',
      fixtures: [['GET', /^\/api\/courses\/1\/assessments\/9\/$/, { ...assessment(9),
        questions: assessment(9).questions.map((q, i) => (i ? q : { ...q, image: '/fixture-media/question.svg', image_alt: PHOTO_ALT })) }]],
      before: {
        script: `() => { const b = [...document.querySelectorAll('[data-ui="v2"] main button')].at(-1); b && b.click() }`,
        ready: `[data-ui="v2"] main img[alt="${PHOTO_ALT}"]`,
      },
    },
    'lecture-question-photo': {
      path: '/courses/1/lectures/7', ready: '[data-ui="v2"] main video',
      fixtures: [['GET', /^\/api\/courses\/\d+\/lectures\/\d+\/checkpoints\/$/, [
        { id: 1, at_seconds: 1, on_wrong: 'retry', completed: false, attempts: 0,
          question: { id: 1, question_type: 'MCQ', text: 'Fixture in-video question', image: PHOTO, image_alt: PHOTO_ALT, max_selections: null,
            choices: [choice(1, 'Fixture choice 1'), choice(2, 'Fixture choice 2')] } }]]],
      before: {
        script: `async () => { const v = document.querySelector('main video'); v.muted = true
          for (let i = 0; i < 100 && v.readyState < 1; i++) await new Promise((r) => setTimeout(r, 50))
          await v.play().catch(() => {}) }`,
        ready: `[role="dialog"] img[alt="${PHOTO_ALT}"]`,
      },
    },
    // the window lost focus on course content: the cover's text must be readable in both themes
    'protection-cover': {
      path: '/courses/1', ready: '[data-screen] h1, main h1',
      before: { script: `() => window.dispatchEvent(new Event('blur'))`, ready: '[role="status"] h2' },
    },
    // AI Speaking Reviewer (boards LMS-60, 61, 62): the answer in each state, My usage, minutes used up
    'speaking-idle': speakingScreen({}),
    // the teacher's marks, a word note (opened) and the model audio before recording (board 67)
    'speaking-guide': speakingScreen({
      reference_text: 'I would like to book a table for two, please.',
      guide: { audio_url: '/fixture-media/speaking.wav', audio_seconds: 4, rhythm: {
        marks: [{ after: 2, mark: 'short_pause' }, { after: 6, mark: 'link' }, { after: 8, mark: 'long_pause' }, { after: 9, mark: 'end' }],
        notes: [{ index: 6, hint: 'TAY-bul', ipa: 'ˈteɪ.bəl', syllables: ['ta', 'ble'], stress: 0 }] },
        word_audio: { table: { url: '/fixture-media/speaking.wav', seconds: 1 }, please: { url: '/fixture-media/speaking.wav', seconds: 1 } } },
    }, { script: `async () => { await (${OPEN_SPEAKING})(); for (let i = 0; i < 100 && !document.querySelector('[data-guide-word]'); i++) await new Promise((r) => setTimeout(r, 25)); document.querySelector('[data-guide-word]').click() }` }),
    'speaking-recording': speakingScreen({}, { script: `async () => {
      // a real MediaRecorder on a generated tone: headless Chrome has no microphone
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = new AudioContext(); const dest = ctx.createMediaStreamDestination(); const osc = ctx.createOscillator(); osc.connect(dest); osc.start(); return dest.stream
      }
      await (${OPEN_SPEAKING})()
      document.querySelector('[data-speaking-recorder] button')?.click()
      await sleep(2300)
    }` }),
    // the language chip: a French question (text direction left to right) and an Arabic one (right to left)
    'speaking-language-fr': speakingScreen({ language: 'fr-FR', language_name: 'Français', reference_text: "Je voudrais un café et un croissant, s'il vous plaît." }),
    'speaking-language-ar': speakingScreen({ language: 'ar-EG', language_name: 'العربية (مصر)', reference_text: 'أنا عايز كوباية شاي من فضلك.' }),
    'speaking-pending': speakingScreen({ latest_recording_id: 91, attempts_made: 1 }, {}, [
      ['GET', /^\/api\/courses\/1\/assessments\/9\/speaking\/502\/recordings\/91\/$/, speakingRecording('pending')]]),
    'speaking-result': speakingScreen({ latest_recording_id: 91, attempts_made: 1 }, {}, [
      ['GET', /^\/api\/courses\/1\/assessments\/9\/speaking\/502\/recordings\/91\/$/, speakingRecording('ready')]]),
    // the marked recording with the teacher's guide under it (flag pronunciation_reference), one recorded word open
    'speaking-result-guide': speakingScreen({ latest_recording_id: 91, attempts_made: 1, reference_text: 'I would like to book a table for two, please.' },
      { script: `async () => { await (${OPEN_SPEAKING})(); for (let i = 0; i < 100 && !document.querySelector('[data-guide-word]'); i++) await new Promise((r) => setTimeout(r, 25)); document.querySelector('[data-guide-word]').click() }` }, [
        ['GET', /^\/api\/courses\/1\/assessments\/9\/speaking\/502\/recordings\/91\/$/, { ...speakingRecording('ready'), guide: {
          audio_url: '/fixture-media/speaking.wav', audio_seconds: 4, rhythm: {
            marks: [{ after: 2, mark: 'short_pause' }, { after: 8, mark: 'long_pause' }, { after: 9, mark: 'end' }],
            notes: [{ index: 6, hint: 'TAY-bul', ipa: 'ˈteɪ.bəl', syllables: ['ta', 'ble'], stress: 0 }] },
          word_audio: { table: { url: '/fixture-media/speaking.wav', seconds: 1 }, please: { url: '/fixture-media/speaking.wav', seconds: 1 } } } }]]),
    // the marked recording with the student's pauses against the teacher's marks (flag pronunciation_reference)
    'speaking-result-pauses': speakingScreen({ latest_recording_id: 91, attempts_made: 1 }, {}, [
      ['GET', /^\/api\/courses\/1\/assessments\/9\/speaking\/502\/recordings\/91\/$/, { ...speakingRecording('ready'), pauses: {
        words: ['I', 'would', 'like', 'to', 'book', 'a', 'table', 'for', 'two,', 'please.'],
        marks: [{ after: 2, mark: 'short_pause', ok: true }, { after: 6, mark: 'link', ok: false }, { after: 8, mark: 'long_pause', ok: false }, { after: 9, mark: 'end', ok: null }],
      } }]]),
    'speaking-used-up': speakingScreen({ out_of_minutes_policy: 'remove_from_total' }, { usage: speakingUsage({ used_minutes: 20, remaining_minutes: 0 }) }),
    'speaking-usage': {
      path: '/my-usage', ready: '[data-screen="usage-v2"] [data-usage-row]',
      fixtures: [['GET', /^\/api\/students\/me\/speaking-usage\/$/, speakingUsage()], SPEAKING_FEATURES],
    },
    account: { path: '/account', ready: '[data-screen="account-v2"] form' },
    // a parent's account: no edit hint, the linked children
    'account-parent': {
      path: '/account', ready: '[data-screen="account-v2"] form', storage: { userType: 'PARENT' },
      fixtures: [
        ['GET', /^\/api\/auth\/me\/$/, parentMe],
        ['GET', /^\/api\/auth\/profile\/$/, { ...accountProfile, user_type: 'PARENT', student_type: null, is_approved: null,
          full_name: 'Fixture Parent', phone_number: '01000000002', details: [],
          children: [{ name: 'Fixture Child One', relation: 'Son', grade: 'Fixture grade 3', school: 'Fixture School' }] }],
      ],
    },
    // the parent home: two children (the selector), every block with data
    parent: {
      path: '/parent-dashboard', ready: '[data-screen="parent-v2"] [data-student]', storage: { userType: 'PARENT' },
      fixtures: [['GET', /^\/api\/auth\/me\/$/, parentMe]],
    },
    // one attempt opened: the teacher feedback and the answers
    'parent-open': {
      path: '/parent-dashboard', ready: '[data-screen="parent-v2"] [data-attempt]', storage: { userType: 'PARENT' },
      fixtures: [['GET', /^\/api\/auth\/me\/$/, parentMe]],
      click: '[data-screen="parent-v2"] [data-attempt] button',
    },
    // a parent with no linked student
    'parent-empty': {
      path: '/parent-dashboard', ready: '[data-screen="parent-v2"] h1', storage: { userType: 'PARENT' },
      fixtures: [['GET', /^\/api\/auth\/me\/$/, parentMe], ['GET', /^\/api\/parent\/dashboard\/$/, { students: [] }]],
    },
    // screens outside the signed-in shell (signedOut: no session in localStorage, as for a visitor)
    login: { path: '/login', ready: '[data-screen="login-v2"] form', signedOut: true },
    // the parent tab chosen: the parent note shows (the tabs exist only with parent_dashboard on)
    'login-parent': {
      path: '/login', ready: '[data-screen="login-v2"] form', signedOut: true,
      click: '[data-screen="login-v2"] [aria-pressed="false"]',
    },
    register: { path: '/register', ready: '[data-screen="register-v2"] [data-track]', signedOut: true },
    // the school track chosen: step 2 of 5, the current form step inside the new frame
    'register-form': {
      path: '/register', ready: '[data-screen="register-v2"] [data-track]', signedOut: true,
      before: {
        script: `() => document.querySelector('[data-screen="register-v2"] [data-track="general"]')?.click()`,
        ready: '[data-screen="register-v2"] [data-steps] [aria-current="step"]',
      },
    },
    // every registration track closed on the server: the notice instead of the choices
    'register-closed': {
      path: '/register', ready: '[data-screen="register-v2"] [role="status"]', signedOut: true,
      fixtures: [['GET', /^\/api\/client-config\/$/, { ...clientConfig, flags: {
        ...FLAGS, registration_track_school: false, registration_track_ig: false, registration_track_adult: false,
      } }]],
    },
    pending: { path: '/pending-approval', ready: '[data-screen="pending-v2"] h1' },
    // the last step of a track: password, documents and "I agree to the terms and the privacy policy"
    'register-consent': {
      path: '/register', ready: '[data-screen="register-v2"] [data-track]', signedOut: true,
      before: {
        script: registerConsentScript(`() => document.querySelector('[data-screen="register-v2"] [data-track="international"]')`),
        ready: '[data-screen="register-v2"] [data-consent]',
      },
    },
    terms: { path: '/terms', ready: '[data-screen="legal-v2"] h2', signedOut: true },
    privacy: { path: '/privacy', ready: '[data-screen="legal-v2"] h2', signedOut: true },
    'return-policy': { path: '/return-policy', ready: '[data-screen="legal-v2"] h2', signedOut: true },
    'not-found': { path: '/fixture-missing-page', ready: '[data-screen="not-found-v2"] h1' },
    // service paused (P2-3): every route shows the paused page, the landing included; signed in, so "Sign out" shows
    paused: { path: '/', ready: '[data-screen="paused-v2"] h1', text: 'Fixture Brand', fixtures: pausedStudentFixtures },
  },
  dashboard: {
    // student follow-up, owner: the events view (every field the current screen shows, nothing else)
    behavior: { path: '/behavior', ready: '[data-screen="behavior-v2"] table tbody tr', fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]] },
    // the sessions view
    behaviorSessions: {
      path: '/behavior', ready: '[data-screen="behavior-v2"] [role="tab"]', fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: { script: `() => document.querySelectorAll('[data-screen="behavior-v2"] [role="tab"]')[1].click()`, ready: '[data-screen="behavior-v2"][data-view="sessions"] table tbody tr' },
    },
    // nothing recorded yet
    behaviorEmpty: {
      path: '/behavior', ready: '[data-screen="behavior-v2"] table',
      fixtures: [
        ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
        ['GET', /^\/api\/dashboard\/behavior\/events\/$/, behaviorPage([])],
      ],
    },
    // reports, owner: every tab; the overview (KPIs, trends, the study-time heatmap)
    reports: { path: '/reports', ready: '[data-screen="reports-v2"] [data-report="overview"] [data-kpi]', fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]] },
    reportsAtRisk: {
      path: '/reports', ready: reportTab('atRisk'), fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: { script: `() => document.querySelector('${reportTab('atRisk')}').click()`, ready: '[data-report="atRisk"] table tbody tr' },
    },
    reportsCourses: {
      path: '/reports', ready: reportTab('courses'), fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: { script: `() => document.querySelector('${reportTab('courses')}').click()`, ready: '[data-report="courses"] [data-funnel] table' },
    },
    reportsExams: {
      path: '/reports', ready: reportTab('exams'), fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: { script: `() => document.querySelector('${reportTab('exams')}').click()`, ready: '[data-report="exams"] table tbody tr' },
    },
    reportsIntegrity: {
      path: '/reports', ready: reportTab('integrity'), fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: { script: `() => document.querySelector('${reportTab('integrity')}').click()`, ready: '[data-report="integrity"] table tbody tr' },
    },
    // a teacher: the tabs their permissions allow
    reportsTeacher: { path: '/reports', ready: '[data-screen="reports-v2"] [data-report="overview"] [data-kpi]' },
    // staff orders, owner: the review queue (proofs waiting), with the first order open in the inspector
    orders: {
      path: '/orders', ready: '[data-screen="orders-v2"] table tbody tr',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      click: '[data-screen="orders-v2"] table tbody tr:first-child button',
    },
    // every order (the All tab): paid, rejected-proof and cancelled rows
    ordersAll: {
      path: '/orders', ready: '[data-screen="orders-v2"] table tbody tr',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      click: '[data-screen="orders-v2"] [role="tab"]:nth-child(2)',
    },
    // an empty view
    ordersEmpty: {
      path: '/orders', ready: '[data-screen="orders-v2"] table',
      fixtures: [
        ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
        ['GET', /^\/api\/dashboard\/orders\/summary\/$/, { total: 0, by_status: {}, revenue: 0, proofs_to_review: 0 }],
        ['GET', /^\/api\/dashboard\/orders\/$/, ordersPage([])],
      ],
    },
    // demo feedback A (cases 1 and 10): the order inspector open beside the table and the payment-proof viewer
    // opened from it, the page back at its normal scroll position so the sticky page header and table header row
    // are in view behind the dialog: the dialog and its backdrop must cover both, in the theme. Phone and desktop.
    ordersProof: {
      path: '/orders', ready: '[data-screen="orders-v2"] table tbody tr', widths: [390, 1440],
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: {
        script: `() => {
          document.querySelector('[data-screen="orders-v2"] table tbody tr:first-child button').click()
          setTimeout(() => {
            document.querySelector('main').scrollTop = 0
            document.querySelector('[data-proof-thumb]')?.click()
          }, 400)
        }`,
        ready: '[data-overlay-layer] [data-proof-full]',
      },
    },
    // a proof whose file cannot be loaded: the "no image" state in the panel instead of an empty box
    ordersProofMissing: {
      path: '/orders', ready: '[data-screen="orders-v2"] table tbody tr', widths: [390, 1440],
      fixtures: [
        ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
        ['GET', /^\/api\/dashboard\/orders\/$/, ordersPage([staffOrder(1, { proof_url: '/fixture-media/missing-proof.png' }), ...ordersQueue.slice(1)])],
      ],
      before: {
        script: `() => document.querySelector('[data-screen="orders-v2"] table tbody tr:first-child button').click()`,
        ready: '[data-inspector] [data-proof-missing]',
      },
    },
    // the content library for an owner: every action, the studio entry points (lecture_studio on)
    library: {
      path: '/library', ready: '[data-screen="library-v2"] table tbody tr',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
    },
    // the assessments tab
    libraryAssessments: {
      path: '/library', ready: '[data-screen="library-v2"] table tbody tr',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      click: '[data-screen="library-v2"] [role="tab"]:nth-child(4)',
    },
    // the edit dialog of an exam whose answer details wait for a date: the setting, the date and "show now"
    libraryResultsDetail: {
      path: '/library', ready: '[data-screen="library-v2"] table tbody tr',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: {
        script: `() => {
          document.querySelector('[data-screen="library-v2"] [role="tab"]:nth-child(4)').click()
          const id = setInterval(() => {
            const row = [...document.querySelectorAll('[data-screen="library-v2"] table tbody tr')].find((r) => r.textContent.includes('Fixture unit 1 exam'))
            const edit = row?.querySelector('svg.lucide-pencil')?.closest('button')
            if (edit) { clearInterval(id); edit.click() }
          }, 50)
        }`,
        ready: '[data-overlay-layer] [data-results-detail] input[type="datetime-local"]',
      },
    },
    // "used in N" opened on the first lecture: course › unit rows, open links, remove-from-here (owner demo feedback)
    libraryUsedIn: {
      path: '/library', ready: '[data-screen="library-v2"] table tbody tr [data-used-in]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: {
        script: `() => document.querySelector('[data-screen="library-v2"] table tbody tr:first-child [data-used-in]').click()`,
        ready: '[data-used-in-dialog] [data-placement]',
      },
    },
    // demo feedback A (case 9): "New" on the lectures tab opens the reused EditDialog, now in the theme
    libraryNewLecture: {
      path: '/library', ready: '[data-screen="library-v2"] table tbody tr', widths: [390, 1440],
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: {
        script: `() => document.querySelector('[data-screen="library-v2"] [data-library-new]').click()`,
        ready: '[data-overlay-layer] [role="dialog"] input',
      },
    },
    // a teacher (views every kind, may change lectures only): no New, no duplicate or delete
    libraryTeacher: { path: '/library', ready: '[data-screen="library-v2"] table tbody tr' },
    // nothing in the library yet
    libraryEmpty: {
      path: '/library', ready: '[data-screen="library-v2"] table',
      fixtures: [
        ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
        ['GET', /^\/api\/dashboard\/library\/lectures\/$/, { count: 0, next: null, previous: null, results: [] }],
      ],
    },
    // ready once the question markers are on the track: the track is drawn as soon as /api/features/ lists
    // interactive_questions, the checkpoints request starts only then (useStudioSession), so the track is empty for
    // one round trip
    studio: { path: '/studio/lectures/4', ready: '[data-testid="studio-v2-question-track"] > button' },
    // a question selected on the timeline: its card over the video and its text / choices in the side panel
    studioQuestion: {
      path: '/studio/lectures/4', ready: '[data-testid="studio-v2-question-track"] > button:nth-child(2)',
      click: '[data-testid="studio-v2-question-track"] > button:nth-child(2)',
    },
    // a photo the server refuses, in the selected question's panel: the message and the chosen file stay
    studioQuestionPhotoError: {
      path: '/studio/lectures/4', ready: '[data-testid="studio-v2-question-track"] > button:nth-child(2)',
      fixtures: [photoRefusal(bankQuestions[0])],
      before: {
        script: pickPhotoAndSave(`document.querySelector('[data-testid="studio-v2-question-track"] > button:nth-child(2)').click()`, 'form[aria-label]'),
        ready: '[data-question-image] [role="alert"]',
      },
    },
    // "Edit chapters" pressed in the outline: the chapter editor in view, its first title focused and highlighted
    studioEditChapters: {
      path: '/studio/lectures/4', ready: '[data-testid="studio-v2-question-track"]',
      click: '[data-action="edit-chapters"]',
    },
    // demo feedback A follow-up: the studio's question dialog (QuestionEditor) in the overlay layer, with the
    // studio's own re-skin (studio-v2.css) carried along
    studioQuestionDialog: {
      path: '/studio/lectures/4', ready: '[data-testid="studio-v2-question-track"]', widths: [390, 1440],
      before: {
        // waits for each element instead of a fixed delay: the track can be ready before its buttons render
        // (CI flake: "Cannot read properties of null (reading 'click')")
        script: `async () => {
          const until = async (sel) => {
            for (let i = 0; i < 100; i++) {
              const el = document.querySelector(sel)
              if (el) return el
              await new Promise((r) => setTimeout(r, 100))
            }
            throw new Error('never appeared: ' + sel)
          }
          ;(await until('[data-testid="studio-v2-question-track"] > button:nth-child(2)')).click()
          ;(await until('[data-edit-question]')).click()
        }`,
        ready: '[data-overlay-layer] [data-overlay-scope] [role="dialog"] input',
      },
    },
    // `click` (optional): a selector clicked once the screen is ready, before the shot.
    courseBuilder: { path: '/courses/3', ready: '[data-staff-ui="v2"] [role="tree"]' },
    courseBuilderItem: {
      path: '/courses/3', ready: '[data-staff-ui="v2"] [role="tree"]',
      click: '[data-staff-ui="v2"] [role="tree"] [role="group"] [role="treeitem"]:nth-child(4) button',
    },
    // the course's students tab: per-student grant and the enrolled list, and no error banner on opening it
    courseBuilderStudents: {
      path: '/courses/3', ready: '[data-staff-ui="v2"] [role="tree"]',
      fixtures: [
        ['GET', /^\/api\/dashboard\/enrollments\/$/, { count: 2, next: null, previous: null, page: 1, results: [
          { id: 1, student_name: 'Fixture Student One', user_phone: '01000000031', source: 'PURCHASE', source_display: 'Purchase', order: 7, created_at: NOW },
          { id: 2, student_name: 'طالب تجريبي', user_phone: '01000000033', source: 'ADMIN', source_display: 'Admin grant', order: null, created_at: NOW },
        ] }],
      ],
      before: {
        script: `() => document.querySelector('[data-staff-ui="v2"] #cb-tab-students')?.click()`,
        ready: '[data-staff-ui="v2"] #cb-panel-students li',
      },
    },
    // demo feedback A: the course builder's "Add to" dialog (the current dialog, now on the theme tokens)
    courseBuilderAdd: {
      path: '/courses/3', ready: '[data-staff-ui="v2"] [role="tree"]', widths: [390, 1440],
      before: {
        script: `() => document.querySelector('[data-add-to-course]').click()`,
        ready: '[data-overlay-layer] [role="dialog"] input',
      },
    },
    // demo feedback (16.png): "Add to" → "Add existing (reuse)", the library list open (titles, "used in", Add)
    courseBuilderAddExisting: {
      path: '/courses/3', ready: '[data-staff-ui="v2"] [role="tree"]', widths: [390, 1440],
      before: {
        script: `() => {
          document.querySelector('[data-add-to-course]').click()
          setTimeout(() => document.querySelector('[data-overlay-layer] [role="dialog"] [data-add-existing]')?.click(), 400)
        }`,
        ready: '[data-overlay-layer] [role="dialog"] [data-library-pick]',
      },
    },
    // the "Edit lecture" dialog of a selected lesson (the library item it loads: a shared, uploaded lecture)
    courseBuilderEditLecture: {
      path: '/courses/3', ready: '[data-staff-ui="v2"] [role="tree"]', widths: [390, 1440],
      fixtures: [['GET', /^\/api\/dashboard\/library\/lectures\/(\d+)\/$/, (m) => libBase(Number(m[1]), 'Fixture lesson 3', {
        description: 'Fixture lecture description.', video_source: 'UPLOAD', video_provider: 'LOCAL', video_url: '',
        video_file_url: '/fixture-media/silence.wav', thumbnail_url: null, duration: 18, duration_seconds: 1080,
        metadata_status: 'DONE', usage_count: 2,
      })]],
      before: {
        script: `() => {
          document.querySelector('[data-staff-ui="v2"] [role="tree"] [role="group"] [role="treeitem"]:nth-child(4) button').click()
          setTimeout(() => document.querySelector('[data-edit-item]')?.click(), 400)
        }`,
        ready: '[data-overlay-layer] [role="dialog"] textarea',
      },
    },
    // staff Students (wave 4 G1): the list, the approval queue, one student's side panel with documents, the profile
    students: { path: '/students', ready: '[data-screen="students-v2"] tbody tr[tabindex]', fixtures: studentFixtures },
    studentsQueue: {
      path: '/students', ready: '[data-screen="students-v2"] tbody tr[tabindex]', fixtures: studentFixtures,
      click: '[data-screen="students-v2"] [role="tab"]:nth-child(2)',
    },
    studentsPanel: {
      path: '/students', ready: '[data-screen="students-v2"] tbody tr[tabindex]', fixtures: studentFixtures,
      click: '[data-screen="students-v2"] tbody tr[tabindex]:nth-child(3)',
    },
    studentProfile: { path: '/students/53/profile', ready: '[data-screen="student-profile-v2"] [role="tablist"]', fixtures: studentFixtures },
    studentProfileExams: {
      path: '/students/53/profile', ready: '[data-screen="student-profile-v2"] [role="tablist"]', fixtures: studentFixtures,
      click: '[data-screen="student-profile-v2"] [role="tab"]:nth-child(2)',
    },
    // reset a student's password: the dialog open on its choice (generate / type), and the password shown once
    studentProfileReset: {
      path: '/students/53/profile', ready: '[data-screen="student-profile-v2"] [data-action="reset-password"]', fixtures: studentFixtures,
      before: {
        script: `() => document.querySelector('[data-screen="student-profile-v2"] [data-action="reset-password"]')?.click()`,
        ready: '[role="dialog"] [data-reset-password-dialog][data-step="choose"] [data-reset-mode]',
      },
    },
    studentProfileResetShown: {
      path: '/students/53/profile', ready: '[data-screen="student-profile-v2"] [data-action="reset-password"]',
      fixtures: [...studentFixtures, ['POST', /^\/api\/dashboard\/students\/53\/reset-password\/$/, { temporary_password: 'fixtr-pass7' }]],
      before: {
        script: `async () => {
          const tick = () => new Promise((r) => setTimeout(r, 120))
          document.querySelector('[data-screen="student-profile-v2"] [data-action="reset-password"]').click()
          await tick()
          document.querySelector('[role="dialog"] [data-action="continue"]').click()
          await tick()
          document.querySelector('[role="dialog"] [data-action="confirm-reset"]').click()
          return true
        }`,
        ready: '[role="dialog"] [data-reset-password-dialog][data-step="shown"] [data-temporary-password]',
      },
    },
    // the v2 staff shell (plan PR 15): side nav with the owner's items and badges from the overview counts,
    // open and collapsed (every shot runs light / dark, ar / en)
    shell: {
      path: '/', ready: '[data-testid="staff-side-nav"]:has([data-badge]):has([data-khatwa-supported])',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
    },
    // the same with the signed powered_by_khatwa switch off: the nav ends at the collapse button
    'shell-khatwa-off': {
      path: '/', ready: '[data-testid="staff-side-nav"] [data-badge]',
      fixtures: [khatwaOff, ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
    },
    shellCollapsed: {
      path: '/', ready: '[data-testid="staff-side-nav"] [data-badge]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      click: '[data-testid="staff-side-nav"] button[aria-expanded="true"]',
    },
    // the staff home for an owner: every block the overview endpoint sends, as it answers today (the KPI row,
    // lecture views, completion); the sales card leads with the month's paid total in the client's currency
    // (demo feedback C). Phone, tablet and desktop widths.
    staffHome: {
      path: '/', ready: '[data-screen="staff-home-v2"] [data-block="sales"] [data-sales="total"] [data-money]',
      widths: [390, 1024, 1440],
      fixtures: [
        ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
        ['GET', /^\/api\/dashboard\/overview\/$/, staffOverviewBoard],
      ],
    },
    // the header search open (§23a): a term typed, the popup with all three sections, the first row active
    'staffHome-search': {
      path: '/', ready: '[data-screen="staff-home-v2"] [data-header-search] input',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      before: {
        script: `() => {
          const input = document.querySelector('[data-screen="staff-home-v2"] [data-header-search] input')
          input.focus()
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Fixture')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          setTimeout(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })), 900)
        }`,
        ready: '[data-header-search] [data-search-section="orders"] [aria-selected="true"], [data-header-search] [data-search-section="students"] [aria-selected="true"]',
      },
    },
    // service paused (P2-4): the staff home with the read-only banner on top, with the support link and without
    'overview-paused': {
      path: '/', ready: 'main:has([data-screen="staff-home-v2"] [data-block="feed"]) > [data-suspended-banner][data-link="yes"]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner], ...pausedState(FIXTURE_SUPPORT_LINK)],
    },
    'overview-paused-nolink': {
      path: '/', ready: 'main:has([data-screen="staff-home-v2"] [data-block="feed"]) > [data-suspended-banner][data-link="no"]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner], ...pausedState(null)],
    },
    // service paused (P2-4): the course builder is read only: no drag handles or draggable rows (the ready selector
    // waits for none), the write buttons dimmed with the reason; then its students tab with the grant input disabled
    'course-builder-paused': {
      path: '/courses/3', widths: [1440],
      ready: 'main:has([data-staff-ui="v2"] [role="tree"] [role="treeitem"]):not(:has([draggable="true"])) > [data-suspended-banner][data-link="yes"]',
      fixtures: pausedState(FIXTURE_SUPPORT_LINK),
    },
    'course-builder-paused-students': {
      path: '/courses/3', widths: [1440],
      ready: 'main:has([data-staff-ui="v2"] [role="tree"]) > [data-suspended-banner][data-link="yes"]',
      fixtures: [
        ...pausedState(FIXTURE_SUPPORT_LINK),
        ['GET', /^\/api\/dashboard\/enrollments\/$/, { count: 1, next: null, previous: null, page: 1, results: [
          { id: 1, student_name: 'Fixture Student One', user_phone: '01000000031', source: 'PURCHASE', source_display: 'Purchase', order: 7, created_at: NOW },
        ] }],
      ],
      before: {
        script: `() => document.querySelector('[data-staff-ui="v2"] #cb-tab-students')?.click()`,
        ready: '[data-staff-ui="v2"] #cb-panel-students input[inputmode="tel"]:disabled',
      },
    },
    // the same screen for a teacher: the endpoint leaves out the blocks the role may not see (no sales, no
    // trend, no student approvals), so the page shows fewer blocks
    staffHomeTeacher: {
      path: '/', ready: '[data-screen="staff-home-v2"] [data-block="feed"]',
      fixtures: [['GET', /^\/api\/dashboard\/overview\/$/, {
        attention: { pending_grading: staffOverview.attention.pending_grading, at_risk: { count: 0, items: [] } },
        today: { lectures_started: 131, exam_submissions: 48 },
        feed: staffOverview.feed.filter((f) => f.type === 'exam_submitted'),
      }]],
    },
    // the question bank (wave 4) for an owner: every action; a teacher's role may not add or delete
    questionBank: {
      path: '/question-bank', ready: '[data-screen="question-bank-v2"] [data-question-text]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
    },
    questionBankEdit: {
      path: '/question-bank', ready: '[data-screen="question-bank-v2"] [data-question-text]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      click: '[data-screen="question-bank-v2"] [data-action="edit"]',
    },
    // a photo the server refuses: the editor stays open with the server's message and the chosen file
    questionBankPhotoError: {
      path: '/question-bank', ready: '[data-screen="question-bank-v2"] [data-question-text]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner], photoRefusal(bankQuestions[0])],
      before: {
        script: pickPhotoAndSave(`document.querySelector('[data-screen="question-bank-v2"] [data-action="edit"]').click()`, '[data-question-form]'),
        ready: '[data-question-image] [role="alert"]',
      },
    },
    questionBankTeacher: { path: '/question-bank', ready: '[data-screen="question-bank-v2"] [data-question-text]' },
    questionBankEmpty: {
      path: '/question-bank', ready: '[data-screen="question-bank-v2"] table',
      fixtures: [['GET', /^\/api\/dashboard\/library\/questions\/$/, bankPage([])]],
    },
    // AI Speaking Reviewer (ai_speaking on): screen 56, the Speaking question in the editor (a new question: type
    // Speaking, the board's text and 3 attempts), screen 57, screen 58 (the request dialog, the 5,000 pack picked), screen 59
    // correct pronunciation and rhythm (board 66; flag pronunciation_reference): the question's own page, one word open
    speakingGuide: {
      path: '/question-bank/speaking/91', ready: '[data-guide-rhythm] [data-word]', widths: [390, 1440],
      fixtures: [...SPEAKING_ON, ...SPEAKING_API,
        ['GET', /^\/api\/client-config\/$/, clientConfigWith({ ...FLAGS, pronunciation_reference: true })],
        ['GET', /^\/api\/dashboard\/library\/questions\/91\/$/, { ...bankQuestion(91, 'SPEAKING', 'اقرا الجملة دي بصوت عالي', { choices: [], default_marks: '10.00', topic_name: 'نطق 1' }),
          speaking: { reference_text: 'I would like to book a table for two, please.', language: 'en-US', max_recording_seconds: 30, max_attempts: 3,
            criteria_points: { accuracy: '4', fluency: '3', completeness: '3' }, seconds_per_attempt: 30 } }],
        ['GET', /^\/api\/dashboard\/speaking\/questions\/91\/guide\/$/, {
          words: 'I would like to book a table for two, please.'.split(' '), show_when: 'BEFORE', stale: false, audio_stale: false,
          rhythm: { marks: [{ after: 2, mark: 'short_pause' }, { after: 6, mark: 'link' }, { after: 8, mark: 'long_pause' }, { after: 9, mark: 'end' }],
            notes: [{ index: 6, hint: 'TAY-bul', ipa: 'ˈteɪ.bəl', syllables: ['ta', 'ble'], stress: 0 }], count_in_fluency: true },
          audio_url: '/fixture-media/speaking.wav', audio_seconds: 4, updated_at: NOW,
          word_audio: { table: { url: '/fixture-media/speaking.wav', seconds: 1 } },
        }]],
      before: { script: `() => document.querySelectorAll('[data-guide-rhythm] [data-word]')[6].click()`, ready: '[data-note-editor]' },
    },
    speakingQuestion: {
      path: '/question-bank', ready: '[data-screen="question-bank-v2"] [data-question-text]',
      fixtures: [...SPEAKING_ON, ...SPEAKING_API],
      before: {
        script: `async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (find) => { for (let i = 0; i < 200; i++) { const el = find(); if (el) return el; await sleep(25) } throw new Error('speaking form: not ready') }
          const set = (el, proto, value, type) => { Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event(type, { bubbles: true })) }
          const ar = document.documentElement.lang === 'ar'
          document.querySelector('[data-screen="question-bank-v2"] header button').click()
          const type = await until(() => document.querySelector('[data-question-form] select option[value="SPEAKING"]')?.parentElement)
          set(type, HTMLSelectElement.prototype, 'SPEAKING', 'change')
          const areas = await until(() => { const a = document.querySelectorAll('[data-question-form] textarea'); return a.length === 2 ? a : null })
          set(areas[0], HTMLTextAreaElement.prototype, ar ? 'اقرا الجملة دي بصوت عالي' : 'Read this sentence aloud', 'input')
          set(areas[1], HTMLTextAreaElement.prototype, 'I would like to book a table for two, please.', 'input')
          set(document.querySelectorAll('[data-question-form] select')[2], HTMLSelectElement.prototype, '3', 'change')   // 0 type, 1 question language, 2 max attempts
          await sleep(300)
        }`,
        ready: '[data-question-form] [data-estimate]',
      },
    },
    // the language dropdown (native names) with French picked and a French reference text
    speakingLanguage: {
      path: '/question-bank', ready: '[data-screen="question-bank-v2"] [data-question-text]',
      fixtures: [...SPEAKING_ON, ...SPEAKING_API],
      before: {
        script: `async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (find) => { for (let i = 0; i < 200; i++) { const el = find(); if (el) return el; await sleep(25) } throw new Error('speaking form: not ready') }
          const set = (el, proto, value, type) => { Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event(type, { bubbles: true })) }
          const ar = document.documentElement.lang === 'ar'
          document.querySelector('[data-screen="question-bank-v2"] header button').click()
          const type = await until(() => document.querySelector('[data-question-form] select option[value="SPEAKING"]')?.parentElement)
          set(type, HTMLSelectElement.prototype, 'SPEAKING', 'change')
          const lang = await until(() => document.querySelector('[data-question-form] select[data-language]'))
          await until(() => lang.querySelector('option[value="fr-FR"]'))
          set(lang, HTMLSelectElement.prototype, 'fr-FR', 'change')
          const areas = await until(() => { const a = document.querySelectorAll('[data-question-form] textarea'); return a.length === 2 ? a : null })
          set(areas[0], HTMLTextAreaElement.prototype, ar ? 'اقرا الجملة دي بصوت عالي' : 'Read this sentence aloud', 'input')
          set(areas[1], HTMLTextAreaElement.prototype, "Je voudrais un café et un croissant, s'il vous plaît.", 'input')
          lang.focus()
          await sleep(300)
        }`,
        ready: '[data-question-form] [data-estimate]',
      },
    },
    aiMinutes: {
      path: '/speaking', ready: '[data-screen="ai-speaking-v2"] [data-student]',
      fixtures: [...SPEAKING_ON, ...SPEAKING_API],
    },
    aiMinutesRequest: {
      path: '/speaking', ready: '[data-screen="ai-speaking-v2"] [data-student]',
      fixtures: [...SPEAKING_ON, ...SPEAKING_API],
      before: {
        script: `async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (find) => { for (let i = 0; i < 200; i++) { const el = find(); if (el) return el; await sleep(25) } throw new Error('request dialog: not ready') }
          document.querySelector('[data-action="request-minutes"]').click()
          const pack = await until(() => document.querySelector('[data-pack="5000"] input'))
          pack.click()
          const note = document.querySelector('[data-request-dialog] textarea')
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(note, document.documentElement.lang === 'ar' ? 'الامتحانات النهائية بتبدأ الأسبوع الجاي.' : 'The final exams start next week.')
          note.dispatchEvent(new Event('input', { bubbles: true }))
          await sleep(200)
        }`,
        ready: '[data-request-dialog] [data-selected]',
      },
    },
    speakingReview: {
      path: '/exams/review/51/speaking/5?attempt=71', ready: '[data-screen="speaking-review-v2"] [data-transcript]',
      fixtures: [...SPEAKING_ON, ['GET', /^\/api\/dashboard\/exam-review\/attempts\/71\/$/, speakingAttempt]],
    },
    speakingReviewNoBanner: {
      path: '/exams/review/51/speaking/5?attempt=71', ready: '[data-screen="speaking-review-v2"] [data-transcript]',
      fixtures: [...SPEAKING_ON, ['GET', /^\/api\/dashboard\/exam-review\/attempts\/71\/$/, speakingAttemptNoBanner]],
    },
    assessmentEditor: { path: '/assessments/9', ready: '[data-screen="assessment-editor-v2"] [data-assessment-summary]' },
    assessmentEditorPicker: {
      path: '/assessments/9', ready: '[data-screen="assessment-editor-v2"] [data-assessment-summary]',
      click: '[data-screen="assessment-editor-v2"] [data-action="add-from-bank"]',
    },
    // Staff & permissions (wave 4 G5) for an owner: the staff users, the add-staff dialog, a custom role's permissions
    staff: { path: '/staff', ready: '[data-screen="staff-v2"] tbody tr td:nth-child(5)', fixtures: staffFixtures },
    staffAdd: {
      path: '/staff', ready: '[data-screen="staff-v2"] [data-action="add-staff"]', fixtures: staffFixtures,
      before: {
        script: `() => document.querySelector('[data-screen="staff-v2"] [data-action="add-staff"]')?.click()`,
        ready: '[role="dialog"] [data-role-option]',
      },
    },
    staffRoles: {
      path: '/staff', ready: '[data-screen="staff-v2"] [role="tab"]', fixtures: staffFixtures,
      before: {
        script: `() => document.querySelectorAll('[data-screen="staff-v2"] [role="tab"]')[1]?.click()`,
        ready: '[data-screen="staff-v2"] [data-role="5"]',
      },
      click: '[data-screen="staff-v2"] [data-role="5"]',
    },
    // settings: the question topics (usage counts) and one row being edited in place
    settings: { path: '/settings', ready: '[data-screen="settings-v2"] tbody tr [aria-pressed]', fixtures: settingsFixtures },
    settingsEdit: {
      path: '/settings', ready: '[data-screen="settings-v2"] tbody tr [data-action="edit"]', fixtures: settingsFixtures,
      click: '[data-screen="settings-v2"] tbody tr [data-action="edit"]',
    },
    // the governorates table (Arabic and English names, one inactive)
    settingsGovernorates: {
      path: '/settings', ready: '[data-screen="settings-v2"] [role="tab"]', fixtures: settingsFixtures,
      before: {
        script: `() => document.querySelectorAll('[data-screen="settings-v2"] [role="tab"]')[3]?.click()`,
        ready: '[data-screen="settings-v2"] [data-lookup="governorates"] tbody tr [aria-pressed]',
      },
    },
    // exams (wave 4), for an owner (grading and management): the grading list, a submission being graded,
    // a read-only one, and exam management with an assessment's questions open
    examReview: { path: '/exams/review', ready: '[data-screen="exam-review-v2"] [data-student-link]', fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]] },
    examReviewEmpty: {
      path: '/exams/review', ready: '[data-screen="exam-review-v2"] table',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner], ['GET', /^\/api\/dashboard\/exam-review\/students\/$/, { ...bankPage([]), page: 1 }]],
    },
    // the grading screen with mixed submissions: the "needs grading" filter (the default), then "all" (demo feedback F)
    examGrading: {
      path: '/exams/review/51?attempt=71', ready: '[data-screen="student-exam-review-v2"]:has([data-grader]) [data-attempt-list] [data-attempt]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
    },
    examGradingAll: {
      path: '/exams/review/51?attempt=71', ready: '[data-screen="student-exam-review-v2"]:has([data-grader]) [data-attempt-list] [data-attempt]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      click: '[data-screen="student-exam-review-v2"] [data-attempt-list] [role="tab"]:last-child',
    },
    examGradingReadOnly: {
      path: '/exams/review/51?attempt=71', ready: '[data-screen="student-exam-review-v2"] [data-grader]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner], ['GET', /^\/api\/dashboard\/exam-review\/attempts\/71\/$/, { ...attemptDetail, can_grade: false }]],
    },
    examsManage: { path: '/exams/manage', ready: '[data-screen="exams-manage-v2"] [data-assessment-title]', fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]] },
    // an assessment that sits in no course or unit: its title cell shows no "course › unit" line (no lone separator)
    examsManageNoCourse: {
      path: '/exams/manage', ready: '[data-screen="exams-manage-v2"] [data-assessment-title]',
      fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner],
        ['GET', /^\/api\/dashboard\/assessments\/$/, { ...bankPage([...staffAssessments, staffAssessment(13, 'Fixture loose quiz', 'QUIZ', { course_title: '', module_title: '' })]), page: 1 }]],
    },
    // a role without the area: the no-access card (v2 look)
    noAccess: { path: '/students', ready: '[data-screen="no-access-v2"]' },
    // the course editor kept in LegacySurface, reached by URL only
    courseLegacy: { path: '/courses/3/legacy', ready: '[data-legacy-surface] h1, [data-legacy-surface] button', fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]] },
    examsManageQuestions: {
      path: '/exams/manage?highlight=9', ready: '[data-screen="exams-manage-v2"] [data-question]', fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      click: '[data-screen="exams-manage-v2"] [data-question] button[aria-expanded]',
    },
    examsManageCreate: {
      path: '/exams/manage', ready: '[data-screen="exams-manage-v2"] [data-assessment-title]', fixtures: [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]],
      click: '[data-screen="exams-manage-v2"] [data-action="new-assessment"]',
    },
  },
}

/** localStorage for a signed-in session, per app. */
/**
 * The localStorage keys that put a shot in `mode` and `lang`. Student app: the redesign is light unless the student
 * chose a theme with the toggle (frontend/src/lib/theme.ts, effectiveTheme), so `theme` alone never makes a v2 screen
 * dark (every v2 "dark" shot used to be the light one); a shot stands for a student who picked `mode` (themeChosen).
 * The current screens ignore themeChosen (saved theme, dark when none), so v1 shots are unchanged. Locked by
 * frontend/src/context/ThemeContext.test.tsx.
 */
export function themeStorage(app, mode, lang) {
  return app === 'dashboard'
    ? { theme: mode, lang, staffTheme: mode, dashboard_lang: lang }
    : { theme: mode, lang, themeChosen: '1' }
}

export const SESSION = {
  student: { refreshToken: 'fixture-refresh', userType: 'STUDENT', sessionUserId: '1' },
  dashboard: { dashboard_access: 'fixture-access', dashboard_refresh: 'fixture-refresh' },
}

/** A unit opened from the course page (the current screen only): its lectures, a document and a quiz. */
const unitDetail = unit(11, 'Fixture unit 1', {
  description: 'Fixture unit description.', lecture_count: 2, document_count: 1, assessment_count: 1,
  children: [unit(111, 'Fixture lesson group')],
  lectures: [lecture(7), lecture(8)],
  documents: [{ id: 22, title: 'Fixture document', description: 'Fixture document description.', file: '/fixture-media/document.svg', file_size: 2048, content_type: 'image/svg+xml', order: 1 }],
  assessments: [{ id: 9, title: 'Fixture unit 1 exam', description: '', assessment_type: 'EXAM', time_limit: 30, order: 1, question_count: 5, total_marks: '5.00' }],
})

/** The staff Courses page asks for a page (?page=); its course picker asks for the plain list. */
const staffCoursesPaged = ['GET', /^\/api\/dashboard\/courses\/$/, (_m, url) => {
  const list = [staffCourse, { ...staffCourse, id: 4, title: 'Fixture Course B', is_active: false, enrollment_count: 0 }]
  return url.searchParams.has('page') ? paged(list, { active: 1 }) : list
}]
const asOwner = [['GET', /^\/api\/dashboard\/staff\/me\/$/, staffOwner]]

/**
 * Flags-off screens (`run.mjs --ui v1`): the CURRENT screens every existing client sees (ui_v2 and staff_ui_v2
 * off). They have no data-screen attributes, so `ready` is a structural selector and `text` (optional) a fixture
 * string that must be on the page: the data has loaded, in either language. The run fails if a redesign root is
 * on the page. Lecture and exam screens run the watermark checks with the current layering (checks.mjs, 'v1').
 * A PR that changes a current screen on purpose updates its entry here; the shots are the release proof
 * (README.md, docs/RELEASES.md).
 */
export const SCREENS_V1 = {
  student: {
    home: { path: '/dashboard', ready: 'main a[href="/courses/1"]', text: 'Fixture Quiz 1' },
    // the phone drawer opened from the header's menu button (below md; at 1440 the button and drawer are hidden)
    menu: { path: '/dashboard', ready: 'main a[href="/courses/1"]', text: 'Fixture Quiz 1', click: 'header [data-shell-menu]' },
    courses: { path: '/courses', ready: 'main a[href="/courses/3"]', text: 'Fixture Course B' },
    course: { path: '/courses/1', ready: 'main a[href="/courses/1/modules/11"]', text: 'Fixture Course A' },
    'course-locked': { path: '/courses/3', ready: 'main h1', text: 'Fixture Course C' },
    module: {
      path: '/courses/1/modules/11', ready: 'main a[href="/courses/1/lectures/7"]', text: 'Fixture lesson group',
      fixtures: [['GET', /^\/api\/courses\/1\/modules\/11\/$/, unitDetail]],
    },
    lecture: { path: '/courses/1/lectures/7', ready: 'main video', text: 'Fixture lesson 7', watermark: 'lecture' },
    // a document with no file: the page's own frame and notice. A file opens in the browser's viewer (an iframe),
    // which made headless Chrome's screenshot hang now and then: not part of the app's screen.
    document: {
      path: '/courses/1/documents/22', ready: 'main h1', text: 'Fixture document description.',
      fixtures: [['GET', /^\/api\/courses\/1\/documents\/22\/$/, { ...unitDetail.documents[0], file: null, file_size: null }]],
    },
    'exam-start': { path: '/courses/1/assessments/9', ready: 'main h1', text: 'Fixture exam description.', watermark: 'exam' },
    // in the exam: press the start button (the last button of the start card)
    exam: {
      path: '/courses/1/assessments/9', ready: 'main h1', text: 'Fixture exam description.', watermark: 'exam',
      before: {
        script: `() => { const b = [...document.querySelectorAll('main button')].at(-1); b && b.click() }`,
        ready: 'main', text: 'Fixture question 1',
      },
    },
    results: { path: '/results', ready: 'main h1', text: 'Fixture teacher feedback' },
    cart: { path: '/cart', ready: 'main a[href="/courses/3"]', text: 'Fixture Course D', fixtures: [['GET', /^\/api\/payments\/cart\/$/, cartWith(2)]] },
    'cart-empty': { path: '/cart', ready: 'main a[href="/courses"]' },
    checkout: { path: '/checkout', ready: 'main a[href="/cart"]', text: 'Fixture Course D', fixtures: [['GET', /^\/api\/payments\/cart\/$/, cartWith(2)]] },
    orders: {
      path: '/orders', ready: 'main h1', text: 'Fixture instructions',
      fixtures: [['GET', /^\/api\/payments\/orders\/$/, [
        order(1, 'PENDING', 'NONE'), order(2, 'PENDING', 'SUBMITTED'), order(3, 'PENDING', 'REJECTED'),
        order(4, 'PAID', 'ACCEPTED', { paid_at: NOW }), order(5, 'CANCELLED', 'NONE'),
      ]]],
    },
    account: { path: '/account', ready: 'main h1', text: 'Fixture School' },
    parent: {
      path: '/parent-dashboard', ready: 'main h1', text: 'Fixture Child One', storage: { userType: 'PARENT' },
      fixtures: [['GET', /^\/api\/auth\/me\/$/, parentMe]],
    },
    login: { path: '/login', ready: 'form input[type="tel"]', signedOut: true },
    register: { path: '/register', ready: 'form button[type="button"]', signedOut: true },
    pending: { path: '/pending-approval', ready: 'h2' },
    // the last step of a track (IG: the second track button), with the consent line
    'register-consent': {
      path: '/register', ready: 'form button[type="button"]', signedOut: true,
      before: { script: registerConsentScript(`() => document.querySelectorAll('form button')[1]`), ready: 'form [data-consent]' },
    },
    terms: { path: '/terms', ready: 'h1 ~ * h2', signedOut: true },
    privacy: { path: '/privacy', ready: 'h1 ~ * h2', signedOut: true },
    'return-policy': { path: '/return-policy', ready: 'h1 ~ * h2', signedOut: true },
    'not-found': { path: '/fixture-missing-page', ready: 'h1' },
    // service paused (P2-3): the same page in the current look
    paused: { path: '/', ready: 'main[data-paused] h1', text: 'Fixture Brand', fixtures: pausedStudentFixtures },
  },
  dashboard: {
    overview: { path: '/', ready: 'main a[href="/exams/review/51?attempt=71"]' },
    // service paused (P2-4): the same home with the read-only banner on top, with the support link and without
    'overview-paused': {
      path: '/', ready: 'main:has(a[href="/exams/review/51?attempt=71"]) > [data-suspended-banner][data-link="yes"]',
      fixtures: pausedState(FIXTURE_SUPPORT_LINK),
    },
    'overview-paused-nolink': {
      path: '/', ready: 'main:has(a[href="/exams/review/51?attempt=71"]) > [data-suspended-banner][data-link="no"]',
      fixtures: pausedState(null),
    },
    courses: { path: '/courses', ready: 'main h1', text: 'Fixture Course B', fixtures: [staffCoursesPaged] },
    courseBuilder: { path: '/courses/3', ready: 'main [role="tree"] [role="treeitem"]' },
    library: { path: '/library', ready: 'main a[href="/studio/lectures/1"]' },
    studio: { path: '/studio/lectures/4', ready: '[data-testid="studio-timeline"]', text: 'Fixture lecture 4' },
    questionBank: { path: '/question-bank', ready: 'main h1', text: 'Fixture question: choose the correct form of the verb.' },
    assessmentEditor: { path: '/assessments/9', ready: 'main h1', text: 'Fixture question: choose the correct form of the verb.' },
    examReview: { path: '/exams/review', ready: 'main h1', text: 'Fixture Student 1', fixtures: asOwner },
    examGrading: { path: '/exams/review/51?attempt=71', ready: 'main h1', text: 'Fixture Student 1', fixtures: asOwner },
    examsManage: { path: '/exams/manage', ready: 'main h1', text: 'Fixture unit 1 exam', fixtures: asOwner },
    students: { path: '/students', ready: 'main h1', text: 'Fixture Student 3', fixtures: studentFixtures },
    studentProfile: { path: '/students/53/profile', ready: 'main [role="tablist"]', text: 'Fixture Student 3', fixtures: studentFixtures },
    orders: { path: '/orders', ready: 'main h1', text: 'Fixture Buyer 1', fixtures: asOwner },
    staff: { path: '/staff', ready: 'main [role="tablist"]', text: 'Fixture Owner', fixtures: staffFixtures },
    reports: { path: '/reports', ready: 'main [role="tablist"]', text: 'Fixture Course A', fixtures: asOwner },
    behavior: { path: '/behavior', ready: 'main a[href="/students/41/profile"]', fixtures: asOwner },
    settings: { path: '/settings', ready: 'main [role="tablist"]', text: 'Fixture grammar', fixtures: settingsFixtures },
    // the staff sign-in page asks for no client config (no flag decides it)
    login: { path: '/login', ready: 'form input', signedOut: true, config: false },
  },
}
