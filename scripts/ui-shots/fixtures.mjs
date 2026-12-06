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
    pending_reviews: 0, latest_results: [], shared_notes: 0,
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
    home: { path: '/dashboard', ready: '[data-ui="v2"] main' },
    courses: { path: '/courses', ready: '[data-ui="v2"] main' },
  },
  dashboard: {},
}

/** localStorage for a signed-in session, per app. */
export const SESSION = {
  student: { refreshToken: 'fixture-refresh', userType: 'STUDENT', sessionUserId: '1' },
  dashboard: { dashboard_refresh: 'fixture-refresh' },
}
