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

// Staff fixtures: a teacher who may build courses and open the studio (made-up account).
const staffMe = {
  id: 2, full_name: 'Fixture Teacher', is_superuser: false, can_manage_staff: false, roles: ['Teacher'],
  permissions: [
    'courses.view_course', 'courses.change_course', 'courses.view_contentplacement', 'courses.change_contentplacement',
    'courses.view_coursemodule', 'courses.view_lecture', 'courses.change_lecture', 'courses.view_document',
    'courses.view_assessment', 'courses.view_question', 'payments.view_enrollment', 'payments.add_enrollment',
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
const lecture = (placement, id, title, duration) => node(placement, 'lecture', id, title, { video_source: 'UPLOAD', video_provider: 'LOCAL', duration })

const courseTree = {
  course_id: 3,
  items: [
    node(1, 'module', 11, 'Fixture unit 1', {}, [
      lecture(11, 101, 'Fixture lesson 1', 12),
      lecture(12, 102, 'Fixture lesson 2', 15),
      node(13, 'document', 201, 'Fixture unit 1 handout', { content_type: 'application/pdf' }),
      lecture(14, 103, 'Fixture lesson 3', 18),
      node(15, 'assessment', 301, 'Fixture unit 1 exam', { assessment_type: 'EXAM', question_count: 20, total_marks: '20.00' }),
    ]),
    node(2, 'module', 12, 'Fixture unit 2', {}, [
      lecture(21, 104, 'Fixture lesson 4', 14),
      { ...lecture(22, 105, 'Fixture lesson 5', 16), item: { id: 105, title: 'Fixture lesson 5', is_active: false, video_source: 'EXTERNAL', duration: 16 } },
    ]),
    node(3, 'module', 13, 'Fixture unit 3', {}, []),
    lecture(4, 106, 'Fixture welcome lesson', 5),
  ],
}

export const DASHBOARD = [
  ['POST', /^\/api\/auth\/token\/refresh\/$/, { access: 'fixture-access', refresh: 'fixture-refresh' }],
  ['GET', /^\/api\/client-config\/$/, clientConfig],
  ['GET', /^\/api\/features\/$/, ['interactive_questions', 'lecture_chapters', 'lecture_studio']],
  ['GET', /^\/api\/dashboard\/staff\/me\/$/, staffMe],
  ['GET', /^\/api\/dashboard\/courses\/3\/$/, staffCourse],
  ['GET', /^\/api\/dashboard\/courses\/3\/tree\/$/, courseTree],
  ['GET', /^\/api\/dashboard\/settings\/(education-systems|english-levels)\/$/, []],
  ['GET', /^\/api\/dashboard\/enrollments\/$/, { count: 0, next: null, previous: null, page: 1, results: [] }],
]

/**
 * Screens to shoot. `ready` is a CSS selector that exists once the screen has rendered; `watermark` runs the
 * position checks of checks.mjs ('lecture' | 'exam'); `click` is clicked once ready, before the shot. Screen
 * PRs add their screens here.
 */
export const SCREENS = {
  student: {
    home: { path: '/dashboard', ready: '[data-ui="v2"] main' },
    courses: { path: '/courses', ready: '[data-ui="v2"] main' },
  },
  dashboard: {
    // `click` (optional): a selector clicked once the screen is ready, before the shot.
    courseBuilder: { path: '/courses/3', ready: '[data-staff-ui="v2"] [role="tree"]' },
    courseBuilderItem: {
      path: '/courses/3', ready: '[data-staff-ui="v2"] [role="tree"]',
      click: '[data-staff-ui="v2"] [role="tree"] [role="group"] [role="treeitem"]:nth-child(4) button',
    },
  },
}

/** localStorage for a signed-in session, per app. */
export const SESSION = {
  student: { refreshToken: 'fixture-refresh', userType: 'STUDENT', sessionUserId: '1' },
  dashboard: { dashboard_access: 'fixture-access', dashboard_refresh: 'fixture-refresh' },
}
