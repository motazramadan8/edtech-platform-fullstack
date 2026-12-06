/**
 * Made-up API answers for the screenshot run (docs/design/redesign.md §6.1). FIXTURE DATA: no real person,
 * phone, client or course. Every name says "Fixture"; every phone is 0100000000x. Never shown in the app.
 *
 * Each entry: [METHOD, path regex (after the API origin), body | (match, url) => body, status?].
 * The first match wins. An API path with no fixture answers 404 and is listed at the end of the run, so a
 * screen PR knows which fixture to add.
 */
const NOW = '2026-01-15T09:00:00Z'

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
  last_accessed: NOW,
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

/** Flags for the shots: the redesign on, everything else at its default. */
export const FLAGS = {
  ui_v2: true, staff_ui_v2: true, cart: true, parent_dashboard: true, behavior_tracking: true,
  content_protection: true, block_devtools: false, landing_new_year_promo: false,
  registration_track_school: true, registration_track_ig: true, registration_track_adult: true,
}

const clientConfig = {
  slug: 'fixture', brand_name: 'Fixture Brand', legal_name: 'Fixture Brand', currency: 'EGP', phone_country: 'EG', flags: FLAGS,
}

export const STUDENT = [
  ['POST', /^\/api\/auth\/token\/refresh\/$/, { access: 'fixture-access', refresh: 'fixture-refresh' }],
  ['GET', /^\/api\/auth\/me\/$/, me],
  ['GET', /^\/api\/client-config\/$/, clientConfig],
  ['GET', /^\/api\/features\/$/, ['interactive_questions', 'lecture_chapters', 'lecture_studio']],
  ['GET', /^\/api\/payments\/cart\/$/, { id: 1, items: [], total: '0.00', item_count: 1, updated_at: NOW }],
  ['GET', /^\/api\/courses\/$/, { count: 3, next: null, previous: null, results: [
    course(1, 'Fixture Course A'), course(2, 'Fixture Course B'), course(3, 'Fixture Course C', { is_enrolled: false, has_access: false }),
  ] }],
  ['GET', /^\/api\/students\/me\/overview\/$/, {
    courses_current: 2, courses_completed: 0, lectures_watched: 9, lectures_total: 24, completion_pct: 37.5,
    this_week: [1, 0, 2, 1, 0, 0, 0], last_week: [0, 1, 1, 0, 2, 0, 1],
    courses: [progress(1, 'Fixture Course A', 7, 12), progress(2, 'Fixture Course B', 2, 12)],
    pending_reviews: 1, latest_results: [result(1, 'Fixture Quiz 1', 85, 'REVIEWED'), result(2, 'Fixture Quiz 2', 55, 'PENDING')],
    shared_notes: 0,
  }],
  // course page: an owned course (units + items at the course root) and a locked one (preview + purchase panel)
  ['GET', /^\/api\/courses\/1\/$/, { ...course(1, 'Fixture Course A'), modules: [] }],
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
]

export const DASHBOARD = [
  ['POST', /^\/api\/auth\/token\/refresh\/$/, { access: 'fixture-access', refresh: 'fixture-refresh' }],
  ['GET', /^\/api\/client-config\/$/, clientConfig],
  ['GET', /^\/api\/features\/$/, ['interactive_questions', 'lecture_chapters', 'lecture_studio']],
]

/**
 * Screens to shoot. `ready` is a CSS selector that exists once the screen has rendered; `watermark` runs the
 * position checks of checks.mjs ('lecture' | 'exam'). Screen PRs add their screens here.
 */
export const SCREENS = {
  student: {
    home: { path: '/dashboard', ready: '[data-screen="home-v2"] [data-course-card]' },
    courses: { path: '/courses', ready: '[data-screen="courses-v2"] [data-course-card]' },
    course: { path: '/courses/1', ready: '[data-screen="course-v2"] h1' },
    'course-locked': { path: '/courses/3', ready: '[data-purchase-panel]' },
  },
  dashboard: {},
}

/** localStorage for a signed-in session, per app. */
export const SESSION = {
  student: { refreshToken: 'fixture-refresh', userType: 'STUDENT', sessionUserId: '1' },
  dashboard: { dashboard_refresh: 'fixture-refresh' },
}
