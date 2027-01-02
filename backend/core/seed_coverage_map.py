"""Which API GETs feed each page and tab of the two apps: the map `manage.py seed_coverage` walks (data, not logic).

The owner rule (local demos): every page and tab shows realistic made-up data, never an empty state, and each
feature ships with its seed (core/management/commands/seed_demo.py) in the same PR. When you add a page, a tab or
a list / aggregate GET endpoint, add a Probe here (or, for a GET that no page lists, an EXEMPT entry with the
reason): core/tests_seed_coverage.py fails on a GET route that is in neither.

A route key is the URL name of an APIView or function view, or `<router basename>:<action>` for a viewset route
(`dash-order:list`, `dash-order:summary`). Detail GETs (`retrieve`) are not listed: a list in front of them is.

Placeholders in `url`, filled from the demo data by seed_coverage:
  {course}      the grammar course (paid, nested modules, final exam)
  {module}      its second unit (direct lectures, a PDF and a quiz)
  {lecture}     the first lecture of its first unit (chapters and in-video questions)
  {document}    a PDF of that course
  {quiz}        the quiz of {module}
  {assessment}  the course's final exam
  {speaking_course} {speaking_assessment} {speaking_question}   the AI speaking demo course, its exam and SPEAKING question
  {speaking_ran_out_student}   the demo student whose speaking answer ran out of minutes (teacher decides)
  {vstream_lecture}   the lecture whose VStream video is ready but was not put on it
  {student}     the main demo student's user id;  {q} a word of that student's name (search)
"""
from dataclasses import dataclass

STAFF_ROLES = ('Owner', 'Administrator', 'Content Manager', 'Teacher', 'Student Affairs', 'Sales')
CONTENT = ('Owner', 'Administrator', 'Content Manager')
TEACHING = ('Owner', 'Administrator', 'Teacher')
STUDENTS_AREA = ('Owner', 'Administrator', 'Student Affairs')
SALES = ('Owner', 'Administrator', 'Sales')
OWNER = ('Owner',)
STUDENT = ('student',)
PARENT = ('parent',)


@dataclass(frozen=True)
class Probe:
    page: str                       # the app and route, then the tab: 'staff /orders · tab Paid'
    route: str                      # route key (see the module docstring)
    url: str                        # path (+ query) with {placeholders}
    roles: tuple[str, ...]          # who opens it: staff role names, 'student', 'parent'
    feature: str = ''               # module key: skipped (not failed) while it is OFF on this server
    fields: tuple[str, ...] = ()    # dotted paths that must all be non-empty; default: the list / `results`
    expect: tuple[tuple[str, object], ...] = ()   # exact values (not an emptiness check), e.g. not paused
    flag: str = ''                  # release flag (core/flags.py): skipped (not failed) while it is off


PROBES: tuple[Probe, ...] = (
    # ── staff dashboard (5184) ───────────────────────────────────────────────
    # the home shows the sections each role may read: one probe per group of roles
    # Home sections of an OFF module are left out of the answer (all-modules-behind-flags.md §3.1), so the fields a
    # module owns sit in their own probe with `feature=` (skipped while OFF, checked when signed ON): the plain
    # demo then reports no false empties, and a signed run still checks every figure.
    Probe('staff / (home) · KPIs, feed, completion', 'dashboard-overview', '/api/dashboard/overview/',
          ('Owner', 'Administrator'), fields=('attention', 'feed', 'completion',
                                              'today.active_students', 'kpis.active_students.value')),
    Probe('staff / (home) · trend, lecture views, students online', 'dashboard-overview', '/api/dashboard/overview/',
          ('Owner', 'Administrator', 'Student Affairs'), feature='student_tracking',
          fields=('trend', 'lecture_views', 'today.online_now')),
    Probe('staff / (home) · attention, feed, active today', 'dashboard-overview', '/api/dashboard/overview/',
          ('Student Affairs',), fields=('attention', 'feed', 'today.active_students')),
    Probe('staff / (home) · completion, lectures today', 'dashboard-overview', '/api/dashboard/overview/',
          ('Content Manager', 'Teacher'), fields=('completion', 'today.lectures_started')),
    Probe('staff / (home) · attention, feed (exams)', 'dashboard-overview', '/api/dashboard/overview/',
          ('Content Manager', 'Teacher'), feature='exams', fields=('attention', 'feed')),
    Probe('staff / (home) · attention, feed, completion', 'dashboard-overview', '/api/dashboard/overview/', ('Sales',),
          fields=('attention', 'feed', 'completion')),
    Probe('staff / (home) · revenue, paid orders this month', 'dashboard-overview', '/api/dashboard/overview/', ('Sales',),
          feature='online_sales', fields=('today.revenue_month', 'today.paid_orders_month')),
    Probe('staff / (home) · header search (students)', 'dashboard-search', '/api/dashboard/search/?q={q}',
          ('Owner', 'Administrator', 'Student Affairs', 'Sales'), fields=('students.items',)),
    Probe('staff / (home) · header search (courses)', 'dashboard-search', '/api/dashboard/search/?q=Grammar',
          ('Content Manager', 'Teacher'), fields=('courses.items',)),
    Probe('staff every page · paused banner (must NOT be paused)', 'dashboard-features-state',
          '/api/dashboard/features-state/', STAFF_ROLES, expect=(('suspended', False),)),
    Probe('staff /courses', 'dash-course:list', '/api/dashboard/courses/', CONTENT),
    Probe('staff /courses/:id · tab Content', 'dash-course:tree', '/api/dashboard/courses/{course}/tree/', CONTENT,
          fields=('items',)),
    Probe('staff /courses/:id · tab Students', 'dash-enrollment:list', '/api/dashboard/enrollments/?course={course}&page=1',
          STAFF_ROLES[:2]),
    Probe('staff /courses/:id/legacy · units', 'dash-module:list', '/api/dashboard/modules/?course={course}', CONTENT),
    Probe('staff /courses/:id/legacy · lectures', 'dash-lecture:list', '/api/dashboard/lectures/?module={module}', CONTENT),
    Probe('staff /courses/:id/legacy · PDFs', 'dash-document:list', '/api/dashboard/documents/?module={module}', CONTENT),
    Probe('staff /courses/:id/legacy · quizzes', 'dash-assessment:list', '/api/dashboard/assessments/?module={module}',
          CONTENT, feature='exams'),
    Probe('staff /exams/manage · all exams and quizzes', 'dash-assessment:list', '/api/dashboard/assessments/',
          CONTENT, feature='exams'),
    Probe('staff /exams/manage · questions of an exam', 'dash-question:list', '/api/dashboard/questions/?assessment={quiz}',
          CONTENT, feature='exams'),
    Probe('staff /library · tab Units', 'lib-module:list', '/api/dashboard/library/modules/?page=1', CONTENT),
    Probe('staff /library · tab Lectures', 'lib-lecture:list', '/api/dashboard/library/lectures/?page=1', CONTENT),
    Probe('staff /library · tab PDFs', 'lib-document:list', '/api/dashboard/library/documents/?page=1', CONTENT),
    Probe('staff /library · tab Exams', 'lib-assessment:list', '/api/dashboard/library/assessments/?page=1', CONTENT,
          feature='exams'),
    Probe('staff /library · unit tree', 'lib-module:tree', '/api/dashboard/library/modules/{module}/tree/', CONTENT,
          fields=('items',)),
    Probe('staff /library · "used in" (unit)', 'lib-module:usages', '/api/dashboard/library/modules/{module}/usages/', CONTENT),
    Probe('staff /library · "used in" (lecture)', 'lib-lecture:usages', '/api/dashboard/library/lectures/{lecture}/usages/', CONTENT),
    Probe('staff /library · "used in" (PDF)', 'lib-document:usages', '/api/dashboard/library/documents/{document}/usages/', CONTENT),
    Probe('staff /library · "used in" (exam)', 'lib-assessment:usages', '/api/dashboard/library/assessments/{assessment}/usages/',
          CONTENT, feature='exams'),
    Probe('staff /library · delete check (unit)', 'lib-module:references', '/api/dashboard/library/modules/{module}/references/', CONTENT),
    Probe('staff /library · delete check (lecture)', 'lib-lecture:references', '/api/dashboard/library/lectures/{lecture}/references/', CONTENT),
    Probe('staff /library · delete check (PDF)', 'lib-document:references', '/api/dashboard/library/documents/{document}/references/', CONTENT),
    Probe('staff /library · delete check (exam)', 'lib-assessment:references',
          '/api/dashboard/library/assessments/{assessment}/references/', CONTENT, feature='exams'),
    Probe('staff /assessments/:id · questions', 'lib-assessment:questions', '/api/dashboard/library/assessments/{assessment}/questions/',
          CONTENT, feature='exams'),
    Probe('staff /question-bank', 'lib-question:list', '/api/dashboard/library/questions/?page=1', CONTENT),
    Probe('staff /question-bank · topics', 'lib-topic:list', '/api/dashboard/library/topics/', CONTENT),
    Probe('staff /studio/lectures/:id', 'studio-lecture', '/api/dashboard/studio/lectures/{lecture}/', CONTENT,
          feature='lecture_studio', fields=('title', 'duration_seconds')),
    Probe('staff /studio/lectures/:id · video status', 'studio-lecture-status', '/api/dashboard/studio/lectures/{lecture}/status/',
          CONTENT, feature='lecture_studio', fields=('duration_seconds',)),
    Probe('staff /studio/lectures/:id · tab Content (chapters)', 'studio-lecture-chapters',
          '/api/dashboard/studio/lectures/{lecture}/chapters/', CONTENT, feature='lecture_chapters'),
    Probe('staff /studio/lectures/:id · tab Content (questions)', 'studio-lecture-checkpoints',
          '/api/dashboard/studio/lectures/{lecture}/checkpoints/', CONTENT, feature='interactive_questions'),
    Probe('staff /exams/review · tab Needs grading', 'dashboard-exam-review-students',
          '/api/dashboard/exam-review/students/?status=pending&page=1', TEACHING, feature='exams'),
    Probe('staff /exams/review · tab All students', 'dashboard-exam-review-students',
          '/api/dashboard/exam-review/students/?status=all&page=1', TEACHING, feature='exams'),
    Probe('staff /exams/review · tab Up to date', 'dashboard-exam-review-students',
          '/api/dashboard/exam-review/students/?status=reviewed&page=1', TEACHING, feature='exams'),
    Probe('staff /exams/review/:userId · tab Needs grading', 'dash-exam-review-attempt:list',
          '/api/dashboard/exam-review/attempts/?user={student}&status=PENDING&page=1', TEACHING, feature='exams'),
    Probe('staff /exams/review/:userId · tab Graded', 'dash-exam-review-attempt:list',
          '/api/dashboard/exam-review/attempts/?user={student}&status=GRADED&page=1', TEACHING, feature='exams'),
    Probe('staff /exams/review/:userId · tab All', 'dash-exam-review-attempt:list',
          '/api/dashboard/exam-review/attempts/?user={student}&page=1', TEACHING, feature='exams'),
    Probe('staff /students · tab All', 'dash-student:list', '/api/dashboard/students/?page=1', STUDENTS_AREA),
    Probe('staff /students · tab Waiting approval', 'dash-student:list', '/api/dashboard/students/?page=1&status=pending',
          STUDENTS_AREA),
    Probe('staff /students · tab Approved', 'dash-student:list', '/api/dashboard/students/?page=1&status=approved',
          STUDENTS_AREA),
    Probe('staff /students · tab Suspended', 'dash-student:list', '/api/dashboard/students/?page=1&status=suspended',
          STUDENTS_AREA),
    Probe('staff /students · tab Other tracks waiting', 'dashboard-pending-students',
          '/api/dashboard/pending-students/?page=1&tracks=IG,ADULT', STUDENTS_AREA),
    Probe('staff /students/:id/profile · tab Overview', 'dashboard-student-profile', '/api/dashboard/student-profiles/{student}/',
          STAFF_ROLES[:2] + ('Teacher', 'Student Affairs'), fields=('progress.courses', 'enrollments', 'overview.courses')),
    Probe('staff /students/:id/profile · tab Exams', 'dashboard-student-profile', '/api/dashboard/student-profiles/{student}/',
          TEACHING, feature='exams', fields=('exams.history', 'exams.trend', 'exams.by_topic')),
    Probe('staff /students/:id/profile · tab Activity', 'dashboard-student-profile', '/api/dashboard/student-profiles/{student}/',
          STUDENTS_AREA, feature='student_tracking', fields=('activity.recent_sessions', 'activity.activity_by_hour',
                                                                'activity.weekly_activity')),
    Probe('staff /students/:id/profile · tab In-video questions', 'interactive-student-results',
          '/api/dashboard/interactive/students/{student}/results/', TEACHING, feature='interactive_questions',
          fields=('lectures', 'summary.attempts')),
    Probe('staff /students/:id/profile · tab Notes', 'dash-student-note:list', '/api/dashboard/student-notes/?student={student}&page=1',
          STAFF_ROLES[:2] + ('Teacher', 'Student Affairs'), feature='student_notes'),
    Probe('staff /orders · summary cards', 'dash-order:summary', '/api/dashboard/orders/summary/', SALES,
          feature='online_sales', fields=('total', 'by_status.PAID', 'by_status.PENDING', 'by_status.CANCELLED',
                                          'proofs_to_review', 'revenue')),
    Probe('staff /orders · tab Proof to review', 'dash-order:list', '/api/dashboard/orders/?queue=to_review&page=1', SALES,
          feature='online_sales'),
    Probe('staff /orders · tab All', 'dash-order:list', '/api/dashboard/orders/?page=1', SALES, feature='online_sales'),
    Probe('staff /orders · tab Pending', 'dash-order:list', '/api/dashboard/orders/?queue=awaiting_activation&page=1', SALES,
          feature='online_sales'),
    Probe('staff /orders · tab Approved', 'dash-order:list', '/api/dashboard/orders/?status=PAID&page=1', SALES,
          feature='online_sales'),
    Probe('staff /orders · tab Cancelled', 'dash-order:list', '/api/dashboard/orders/?status=CANCELLED&page=1', SALES,
          feature='online_sales'),
    Probe('staff /staff · tab Staff users', 'dash-staff:list', '/api/dashboard/staff/', OWNER),
    Probe('staff /staff · tab Roles', 'dash-role:list', '/api/dashboard/roles/', OWNER),
    Probe('staff /staff · role editor permissions', 'dashboard-permissions', '/api/dashboard/permissions/', OWNER),
    Probe('staff /staff · role picker', 'dash-staff:roles', '/api/dashboard/staff/roles/', OWNER),
    Probe('staff /reports · tab Overview', 'report-overview', '/api/dashboard/reports/overview/?days=30', STAFF_ROLES[:2],
          feature='reports', fields=('series', 'heatmap', 'kpis.active_students.value', 'kpis.exam_submissions.value',
                                     'kpis.watch_hours.value')),
    Probe('staff /reports · tab At risk', 'report-at-risk', '/api/dashboard/reports/at-risk/?page=1', STAFF_ROLES[:2],
          feature='reports'),
    Probe('staff /reports · tab Courses', 'report-courses', '/api/dashboard/reports/courses/?days=30', STAFF_ROLES[:2],
          feature='reports'),
    Probe('staff /reports · tab Courses · lectures of a course', 'report-course-lectures',
          '/api/dashboard/reports/courses/{course}/lectures/?days=30', STAFF_ROLES[:2], feature='reports'),
    Probe('staff /reports · tab Exams', 'report-exams', '/api/dashboard/reports/exams/?days=30', STAFF_ROLES[:2],
          feature='reports', fields=('results', 'distribution', 'hardest_questions', 'totals.attempts')),
    Probe('staff /reports · tab Integrity', 'report-integrity', '/api/dashboard/reports/integrity/?days=30&page=1',
          STAFF_ROLES[:2], feature='reports', fields=('results', 'daily', 'by_type')),
    Probe('staff /behavior · tab Events', 'dash-behavior-event:list', '/api/dashboard/behavior/events/?page=1',
          STUDENTS_AREA, feature='student_tracking'),
    Probe('staff /behavior · tab Sessions', 'dash-behavior-session:list', '/api/dashboard/behavior/sessions/?page=1',
          STUDENTS_AREA, feature='student_tracking'),
    Probe('staff /settings · tab Question topics', 'dash-question-topic:list', '/api/dashboard/settings/question-topics/', CONTENT),
    Probe('staff /settings · tab Note categories', 'dash-note-category:list', '/api/dashboard/settings/note-categories/',
          STAFF_ROLES[:2], feature='student_notes'),
    Probe('staff /settings · tab Nationalities', 'dash-nationality:list', '/api/dashboard/settings/nationalities/', STAFF_ROLES[:2]),
    Probe('staff /settings · tab Governorates', 'dash-governorate:list', '/api/dashboard/settings/governorates/', STAFF_ROLES[:2]),
    Probe('staff /settings · tab Education systems', 'dash-edu-system:list', '/api/dashboard/settings/education-systems/',
          STAFF_ROLES[:2]),
    Probe('staff /settings · tab Contact slots', 'dash-contact-slot:list', '/api/dashboard/settings/contact-slots/', STAFF_ROLES[:2]),
    Probe('staff /settings · tab English levels', 'dash-eng-level:list', '/api/dashboard/settings/english-levels/', STAFF_ROLES[:2]),

    # ── student app (5183), the main demo student ────────────────────────────
    Probe('student /dashboard (home)', 'my-overview', '/api/students/me/overview/?v=2', STUDENT,
          fields=('courses', 'continue_lecture')),
    Probe('student /dashboard (home) · results, to-do', 'my-overview', '/api/students/me/overview/?v=2', STUDENT,
          feature='exams', fields=('latest_results', 'todo')),
    Probe('student /dashboard (home) · this week, study minutes', 'my-overview', '/api/students/me/overview/?v=2', STUDENT,
          feature='student_tracking', fields=('this_week', 'study_minutes_week')),
    Probe('student /dashboard · weekly goal', 'my-goal', '/api/students/me/goal/', STUDENT,
          fields=('weekly_minutes', 'minutes_this_week')),
    Probe('student /courses and home · my courses', 'course:list', '/api/courses/', STUDENT),
    Probe('student /courses/:id', 'course:tree', '/api/courses/{course}/tree/', STUDENT,
          fields=('items', 'opened_lecture_ids', 'completed_lecture_ids')),
    Probe('student /courses/:id · units', 'course-module-list:list', '/api/courses/{course}/modules/', STUDENT),
    Probe('student /courses/:id/modules/:id · exams', 'module-assessment-list:list',
          '/api/courses/{course}/modules/{module}/assessments/', STUDENT, feature='exams'),
    Probe('student /courses/:id/lectures/:id · chapters', 'lecture-chapters',
          '/api/courses/{course}/lectures/{lecture}/chapters/', STUDENT, feature='lecture_chapters'),
    Probe('student /courses/:id/lectures/:id · in-video questions', 'lecture-checkpoints',
          '/api/courses/{course}/lectures/{lecture}/checkpoints/', STUDENT, feature='interactive_questions'),
    Probe('student /results', 'my-results', '/api/students/me/results/?page=1', STUDENT, feature='exams',
          fields=('results', 'overview.trend', 'overview.by_topic', 'overview.mistakes')),
    Probe('student /results · teacher notes', 'my-notes', '/api/students/me/notes/?page=1', STUDENT, feature='student_notes'),
    Probe('student /results · in-video questions', 'interactive-my-results', '/api/interactive/me/results/', STUDENT,
          feature='interactive_questions', fields=('lectures', 'summary.attempts')),
    Probe('student /cart', 'cart', '/api/payments/cart/', STUDENT, feature='online_sales', fields=('items',)),
    Probe('student /orders', 'order-list', '/api/payments/orders/', STUDENT, feature='online_sales'),
    Probe('student /courses · my licences', 'enrollment-list', '/api/payments/enrollments/', STUDENT),
    Probe('student /account', 'auth-profile', '/api/auth/profile/', STUDENT, fields=('details',)),
    Probe('student top bar · notifications', 'notification-list', '/api/notifications/', STUDENT,
          fields=('results', 'unread_count')),

    # ── parent portal (5183), the main student's father ──────────────────────
    Probe('parent /parent-dashboard', 'parent-dashboard', '/api/parent/dashboard/', PARENT, feature='parent_portal',
          fields=('students',)),
    Probe('parent /account · children', 'auth-profile', '/api/auth/profile/', PARENT, fields=('children',)),
    # ── AI speaking (signed feature ai_speaking; minutes and packs come from DemoReviewerClient, SPEAKING_DEMO) ──
    Probe('staff /speaking · tab Settings', 'speaking-settings', '/api/dashboard/speaking/settings/', CONTENT,
          feature='ai_speaking', fields=('default_student_minutes', 'out_of_minutes_policy')),
    Probe('staff /speaking · tab Minutes pool', 'speaking-pool', '/api/dashboard/speaking/pool/', CONTENT,
          feature='ai_speaking', fields=('limit_minutes', 'used_minutes', 'remaining_minutes')),
    Probe('staff /speaking · tab Students', 'speaking-students', '/api/dashboard/speaking/students/', CONTENT,
          feature='ai_speaking'),
    Probe('staff /speaking · tab Packs', 'speaking-packs', '/api/dashboard/speaking/packs/', CONTENT,
          feature='ai_speaking'),
    Probe('staff /speaking · tab Extra-minute requests', 'speaking-extra-requests',
          '/api/dashboard/speaking/extra-requests/', CONTENT, feature='ai_speaking'),
    Probe('staff /questions · speaking language dropdown', 'speaking-locales', '/api/dashboard/speaking/locales/', CONTENT,
          feature='ai_speaking', fields=('results',)),
    Probe('staff /courses/:id · speaking estimate', 'speaking-course-estimate',
          '/api/dashboard/speaking/courses/{speaking_course}/estimate/', CONTENT, feature='ai_speaking',
          fields=('questions', 'minutes_per_student')),
    Probe('staff /exams/review/:userId · speaking answer out of minutes (the teacher decides)', 'dash-exam-review-attempt:list',
          '/api/dashboard/exam-review/attempts/?user={speaking_ran_out_student}&status=PENDING&page=1', TEACHING,
          feature='ai_speaking'),
    Probe('student /exams/:id · my recordings of a speaking question', 'speaking-recordings',
          '/api/courses/{speaking_course}/assessments/{speaking_assessment}/speaking/{speaking_question}/recordings/',
          STUDENT, feature='ai_speaking'),
    Probe('student /exams/:id · rhythm and pauses of a marked recording', 'speaking-recordings',
          '/api/courses/{speaking_course}/assessments/{speaking_assessment}/speaking/{speaking_question}/recordings/',
          STUDENT, feature='ai_speaking', flag='pronunciation_reference', fields=('results.0.pauses.marks',)),
    Probe('student /account · my speaking minutes', 'my-speaking-usage', '/api/students/me/speaking-usage/', STUDENT,
          feature='ai_speaking', fields=('recent_recordings', 'allowance_minutes', 'used_minutes')),
    # ── VStream (signed feature vstream_video; the screen arrives with PR-V4, the read endpoint is seeded now) ──
    Probe('staff /studio · VStream videos', 'vstream-videos', '/api/vstream/videos/', CONTENT, feature='vstream_video',
          fields=('results',)),
    Probe('staff /studio/lectures/:id · video ready but not on the lecture', 'studio-lecture',
          '/api/dashboard/studio/lectures/{vstream_lecture}/', CONTENT, feature='vstream_video', fields=('vstream.attach',)),
    # ── devices per student (signed feature device_limit) ──
    Probe('staff /settings · tab Student devices', 'device-limit-settings', '/api/dashboard/student-devices/settings/',
          ('Owner', 'Administrator'), feature='device_limit', fields=('limit', 'over_limit')),
    Probe('staff /students/:id/profile · tab Overview (devices)', 'student-devices', '/api/dashboard/student-devices/{student}/',
          STUDENTS_AREA, feature='device_limit', fields=('devices', 'academy_limit', 'automatic_sign_outs_30d')),
)

# GET routes that no page lists as a table, chart or card: identity, plumbing, single-object details, media, and
# API-only reads. One line of reason each.
EXEMPT: dict[str, str] = {
    'course-lecture-vstream': 'a signed player address for one student and lecture, not page data',
    'vstream-staff-playback': 'a signed player address for the studio preview, not page data',
    'vstream-demo-player': 'the local demo stand-in player page (DEBUG only), not data',
    'vstream-upload-status': 'progress of one VStream upload, polled by the lecture studio while it runs',
    'vstream-video': 'one VStream video status (detail of the listed videos, staff studio)',
    'course-locks': "a course's exam-lock rules (staff builder panel; no seeded locks: off by default for every course)",
    'course-lock-overrides': 'exceptions of one lock rule (staff panel detail; none by default)',
    'auth-me': 'identity of the signed-in user (no list)',
    'dash-staff:me': 'identity and permissions of the signed-in staff member (no list)',
    'client-config': 'platform plumbing',
    'features': 'platform plumbing',
    'health': 'platform plumbing',
    'service-status': 'platform plumbing (the paused page reads it; the demo is not paused)',
    'protection-status': 'content protection state of the signed-in student (no list)',
    'api-root': "DRF router root (lists the router's routes)",
    'internal-stats': 'ops metrics for the control panel (another session), never a platform page',
    'internal-sales-events': 'the reporting agent\'s outbox read (internal network + shared secret), never a page',
    'internal-sales-events-ack': 'the reporting agent\'s outbox ack (POST, internal), never a page',
    'internal-sales-totals': 'the reporting agent\'s signed monthly sales totals read (internal, GET), never a page',
    'internal-learning': 'the reporting agent\'s daily learning document (internal, POST), never a page',
    'media-signed-file': 'a private file behind a signed link',
    'hls-master': 'HLS playlist of an uploaded video (the demo lectures use an external player)',
    'hls-variant': 'HLS playlist of an uploaded video (the demo lectures use an external player)',
    'hls-key': 'HLS key of an uploaded video (the demo lectures use an external player)',
    'course-lecture-playback:playback': 'one lecture\'s player data (detail)',
    'course-lecture-search:search': 'in-lesson search: results only for a typed query (detail)',
    'my-result-detail': 'one attempt (detail of /results)',
    'order-detail': 'one order (detail of /orders, the checkout page)',
    'registration-choices': 'registration form lookups (seed_choices fills them)',
    'question-types': 'static list of question types',
    'general-student:field_choices': 'registration form lookups',
    'ig-student:field_choices': 'registration form lookups',
    'adult-learner:field_choices': 'registration form lookups',
    'general-student:list': 'legacy students API: no page lists it (the staff pages use dash-student)',
    'ig-student:list': 'legacy students API: no page lists it (the staff pages use dash-student)',
    'adult-learner:list': 'legacy students API: no page lists it (the staff pages use dash-student)',
    'nationality:list': 'registration lookups (seed_choices); staff see them under /settings',
    'governorate:list': 'registration lookups (seed_choices); staff see them under /settings',
    'education-system:list': 'registration lookups (seed_choices); staff see them under /settings',
    'contact-time-slot:list': 'registration lookups (seed_choices); staff see them under /settings',
    'english-level:list': 'registration lookups (seed_choices); staff see them under /settings',
    'behavior-session:list': 'the tracker\'s own API (students write sessions); no page lists it',
    'behavior-event:list': 'the tracker\'s own API (students write events); no page lists it',
    'placement:list': 'write API of the course builder (POST / reorder); the builder reads the course tree',
    'lib-assessment-question:list': 'write API of the exam editor; it reads lib-assessment:questions',
    'dash-choice:list': 'write API of the exam editor (choices are read with their question)',
    'dashboard-stats': 'v1 stat cards API: no current page reads it (the home reads dashboard-overview)',
    'report-idle': 'reports API with no page yet (hook defined, unused)',
    'report-exam-time': 'reports API with no page yet (hook defined, unused)',
    'report-watch-time': 'reports API with no page yet (hook defined, unused)',
    'interactive-lecture-results': 'per-lecture in-video results API with no page yet',
    'speaking-recording': 'AI speaking: one recording (detail)',
    'speaking-guide': 'correct pronunciation of one speaking question (detail; flag pronunciation_reference, off by default; seeded)',
    'speaking-audio': 'AI speaking: a recording behind a signed link (the staff review payload issues it; the demo serves a generated tone)',
}
