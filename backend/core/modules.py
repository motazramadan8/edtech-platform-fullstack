"""Ownership table of the platform modules (docs/design/all-modules-behind-flags.md §4.1). Data, not logic.

For every signed module key: its routes, its admin models and its own models (the tables whose rows mean "this
server uses the module": the deploy features gate reads them). For every route, core or module, the other
modules whose data it reads (READS). Core routes, admin models and Celery tasks are listed explicitly, each with
a one-line reason.

A route is named by its URL name, or for a router-generated route by the router's basename (it covers list,
detail and every action). Nothing here switches anything: `gated()` / `gated_viewset()` in the URL table gate a
route, `GatedAdminMixin` an admin model, `feature_task` a Celery task (core/feature_entitlements.py). The walkers
(core/module_walkers.py) compare this table with the code; today they only REPORT what differs (§7 PR 3) and
become strict in PR 11.

Core code never names a client: which server has which module lives only in that server's signed file.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Module:
    routes: tuple[str, ...] = ()        # URL names / router basenames that belong to this module only
    admin_models: tuple[str, ...] = ()  # 'app_label.ModelName' registered in the Django admin
    models: tuple[str, ...] = ()        # the module's own tables ('app_label.ModelName')
    tasks: tuple[str, ...] = ()         # Celery task names
    # Gated inside each view (requires_feature in get_permissions), not in the URL table: the walker cannot see it.
    per_view: bool = False
    note: str = ''


MODULES: dict[str, Module] = {
    'exams': Module(
        routes=(
            'my-results', 'my-result-detail', 'question-types', 'module-assessment-list',
            'module-assessment-detail', 'course-assessment-detail', 'course-assessment-start',
            'course-assessment-submit',
            'course-locks', 'course-lock-rule', 'course-lock-overrides', 'course-lock-override-revoke',
            'lib-assessment', 'lib-assessment-question', 'dash-assessment',
            'dash-question', 'dash-choice', 'dash-exam-review-attempt', 'dashboard-exam-review-students',
        ),
        admin_models=('courses.Assessment', 'courses.AssessmentAttempt', 'courses.AssessmentStart'),
        # The question bank (Question, QuestionChoice, QuestionTopic; library/questions, library/topics, settings/
        # question-topics) is core (design §2.1, §8.1): interactive lecture questions read and edit it with exams OFF.
        # Only the assessment-scoped editor endpoints (dash-question, dash-choice) belong to exams.
        models=('courses.Assessment', 'courses.AssessmentQuestion', 'courses.AssessmentAttempt',
                'courses.AnswerReview', 'courses.AssessmentStart',
                'courses.ContentLockRule', 'courses.ContentLockTarget', 'courses.ContentLockOverride'),
    ),
    'online_sales': Module(
        routes=('cart', 'cart-add', 'cart-remove', 'cart-clear', 'checkout', 'order-list', 'order-detail',
                'order-proof', 'dash-order'),
        admin_models=('payments.Order', 'payments.Cart'),
        models=('payments.Cart', 'payments.CartItem', 'payments.Order', 'payments.OrderItem'),
        note='server flag `cart` stays a sub-switch; enrollments are core',
    ),
    'parent_portal': Module(
        routes=('parent-dashboard',),
        models=('students.ParentStudentLink', 'students.FormerParentLink'),
        note='server flag `parent_dashboard` stays a sub-switch',
    ),
    'student_tracking': Module(
        routes=('track-event', 'behavior-session', 'behavior-event', 'dash-behavior-session',
                'dash-behavior-event'),
        admin_models=('tracking.BehaviorSession', 'tracking.BehaviorEvent'),
        models=('tracking.BehaviorSession', 'tracking.BehaviorEvent'),
        # Content protection and its own events are core (§8.1 row 2): /api/tracking/protection/, the HLS
        # download-tool refusal and its BehaviorEvent row keep working with student_tracking OFF.
        note='server flag `behavior_tracking` stays a sub-switch (on /api/tracking/ and /api/dashboard/behavior/ '
             'alike); /api/tracking/protection/ is core',
    ),
    'student_notes': Module(
        routes=('my-notes', 'dash-student-note', 'dash-note-category'),
        models=('students.StudentNote', 'settings_app.NoteCategory'),
    ),
    'reports': Module(
        routes=('report-overview', 'report-at-risk', 'report-courses', 'report-course-lectures', 'report-exams',
                'report-integrity', 'report-idle', 'report-exam-time', 'report-watch-time'),
        note='no tables of its own: it reads the other modules (READS)',
    ),
    # Already signed, gated per view with requires_feature (not by gated() in the URL table).
    'lecture_chapters': Module(
        routes=('lecture-chapters', 'studio-lecture-chapters'),
        models=('interactive.LectureChapter',),
        per_view=True,
    ),
    'interactive_questions': Module(
        routes=('lecture-checkpoints', 'checkpoint-answer', 'studio-lecture-checkpoints',
                'studio-lecture-checkpoint', 'interactive-student-results', 'interactive-lecture-results',
                'interactive-my-results'),
        models=('interactive.LectureCheckpoint', 'interactive.CheckpointAttempt'),
        per_view=True,
    ),
    # Gated per view with requires_feature (speaking/views.py); needs `exams`. Its question type SPEAKING and the extra
    # keys on exam review payloads follow the key too (courses.question_types.speaking_enabled).
    'ai_speaking': Module(
        routes=('speaking-recordings', 'speaking-recording', 'my-speaking-usage', 'speaking-settings', 'speaking-pool',
                'speaking-students', 'speaking-student-limit', 'speaking-packs', 'speaking-extra-requests',
                'speaking-course-estimate', 'speaking-audio', 'speaking-guide', 'speaking-guide-audio', 'speaking-guide-word'),
        models=('speaking.SpeakingConfig', 'speaking.SpeakingAttempt', 'speaking.SpeakingSettings',
                'speaking.PronunciationGuide'),
        per_view=True,
    ),
    # Gated per view with requires_feature (vstream/views.py); needs `lecture_studio`.
    'vstream_video': Module(
        routes=('vstream-webhook', 'vstream-videos', 'vstream-video', 'vstream-video-reprocess', 'vstream-upload-session',
                'vstream-upload-status', 'vstream-demo-tus', 'course-lecture-vstream', 'vstream-staff-playback',
                'vstream-demo-player'),
        models=('vstream.VStreamVideo', 'vstream.VStreamWebhookEvent', 'vstream.VStreamPlaybackGrant',
                'vstream.VStreamUsageSnapshot'),
        tasks=('vstream.tasks.reconcile_videos', 'vstream.tasks.retry_attach', 'vstream.tasks.resume_attach_retries',
               'vstream.tasks.snapshot_usage'),
        per_view=True,
        note='rows are kept forever (docs/VSTREAM_VIDEO.md); the staff library list and upload arrive in later PRs',
    ),
    # Gated per view with requires_feature (devices/views.py); sign-in, refresh and the access token check are core code
    # that asks devices.services.enabled().
    'device_limit': Module(
        routes=('device-limit-settings', 'student-devices', 'student-device-limit', 'student-device-remove'),
        models=('devices.StudentDevice', 'devices.StudentDeviceLimit', 'devices.DeviceLimitSettings', 'devices.ExamDevice'),
        per_view=True,
        note='removing a device keeps its row (docs/DEVICE_LIMIT.md)',
    ),
    'lecture_studio': Module(
        routes=('studio-lecture-create', 'studio-lecture', 'studio-lecture-upload', 'studio-lecture-upload-file',
                'studio-lecture-status', 'studio-lecture-duration', 'studio-lecture-publish'),
        per_view=True,
        note='no tables of its own (it edits core lectures)',
    ),
}

# Core routes: never gated. Reason per route (or router basename).
CORE_ROUTES: dict[str, str] = {
    **{n: 'accounts and sign-in' for n in ('auth-login', 'auth-token-refresh', 'auth-me', 'auth-logout',
                                            'auth-profile', 'auth-change-password')},
    **{n: 'students: registration' for n in ('general-student', 'ig-student', 'adult-learner')},
    **{n: 'settings lookups for registration' for n in ('nationality', 'governorate', 'education-system',
                                                         'contact-time-slot', 'english-level',
                                                         'registration-choices')},
    **{n: 'courses and content (the smallest package)' for n in (
        'course', 'course-module-list', 'course-module-detail', 'course-lecture-detail', 'course-document-detail',
        'hls-master', 'hls-variant', 'hls-key', 'dash-course', 'lib-module', 'lib-lecture', 'lib-document',
        'placement', 'dash-module', 'dash-lecture', 'dash-document')},
    **{n: 'enrollment is access control, not sales' for n in ('enrollment-list', 'dash-enrollment')},
    **{n: 'students: approval and profile' for n in ('dash-student', 'dashboard-student-profile',
                                                      'dashboard-student-actions', 'dashboard-pending-students')},
    **{n: 'staff and roles' for n in ('dash-staff', 'dash-role', 'dashboard-permissions')},
    **{n: 'settings lookups (staff)' for n in ('dash-nationality', 'dash-governorate', 'dash-edu-system',
                                               'dash-contact-slot', 'dash-eng-level')},
    **{n: 'overview and stats (sections hide per module)' for n in ('dashboard-stats', 'dashboard-overview',
                                                                     'my-overview')},
    'course-lecture-search': 'courses and content: in-lesson search',
    'dashboard-search': 'staff search (each section only with its read permission; the orders section reads online_sales, READS)',
    **{n: 'in-app notifications (each kind follows its producer module)' for n in (
        'notification-list', 'notification-read', 'notification-read-all')},
    **{n: 'courses and content: lesson progress and study goal' for n in ('course-lecture-progress',
                                                                          'course-lecture-complete', 'my-goal')},
    'protection-status': 'content protection (a core server flag, not sold)',
    'media-signed-file': 'private media: signed links',
    'serve': 'public media in local debug mode',
    'client-config': 'platform plumbing',
    'features': 'platform plumbing: the frontends read features here',
    'dashboard-features-state': 'platform plumbing: the staff banner about the flags file',
    'service-status': 'platform plumbing: the paused page',
    'health': 'platform plumbing: the deploy reads health',
    'api-root': "DRF router root (lists the router's routes)",
}
# Core routes that read a module's table on purpose and keep reading it while that module is OFF (owner decision,
# 2026-12-08, QUESTIONS flags PR 7 #3): route -> (module key, what it reads and why). Unlike READS (that module's
# data is left out while OFF), these reads are core. The run-time reads check (module_walkers.reads_findings)
# accepts them: report mode today, PR 11 strict mode consults the same table.
CORE_READS: dict[str, tuple[str, str]] = {
    'protection-status': ('student_tracking',
                          'download_tool_detected events only: content protection is core (§8.1 row 2)'),
}

# Rows of a module's own tables that are core data, not "this server uses the module" (owner decision, 2026-12-08,
# QUESTIONS flags PR 7 #3): the deploy features gate's has-data check (core/feature_deploy.module_has_data) does
# not count them. Model label -> (field, values, reason). The table is split later only if needed.
CORE_ROWS: dict[str, tuple[str, tuple[str, ...], str]] = {
    'tracking.BehaviorEvent': ('event_type', ('download_tool_detected',),
                               'content protection is core (§8.1 row 2): the HLS download-tool refusal records '
                               'these (tracking/protection.py DOWNLOAD_TOOL)'),
}

# The Django admin's own pages (index, login, app lists) are core; its model pages follow the admin model.
CORE_URL_NAMESPACES: dict[str, str] = {'admin': 'Django admin: per model, see CORE_ADMIN_MODELS below'}

CORE_ADMIN_MODELS: dict[str, str] = {
    'accounts.User': 'accounts and sign-in',
    'auth.Group': 'staff roles',
    'courses.Course': 'courses and content',
    'courses.CourseModule': 'courses and content',
    'courses.Lecture': 'courses and content',
    'courses.Document': 'courses and content',
    'students.GeneralSecondaryStudent': 'students',
    'students.IGStudent': 'students',
    'students.AdultLearner': 'students',
    'payments.Enrollment': 'enrollment is access control, not sales',
    'settings_app.Nationality': 'settings lookups',
    'settings_app.Governorate': 'settings lookups',
    'settings_app.EducationSystem': 'settings lookups',
    'settings_app.ContactTimeSlot': 'settings lookups',
    'settings_app.EnglishLevel': 'settings lookups',
    'token_blacklist.OutstandingToken': 'accounts and sign-in (JWT blacklist)',
    'token_blacklist.BlacklistedToken': 'accounts and sign-in (JWT blacklist)',
}

CORE_TASKS: dict[str, str] = {
    'courses.tasks.extract_video_metadata': 'courses and content: lecture video metadata',
    'courses.tasks.transcode_lecture_hls': 'courses and content: lecture video transcoding',
}

# Every route (module or core) that reads another module's data: those modules' fields and items are left out
# while they are OFF (module_fields()); the route's own key still decides whether it answers at all.
READS: dict[str, tuple[str, ...]] = {
    'course': ('exams', 'online_sales'),       # the student course tree: assessments; `in_cart` (§8.1 row 3)
    'course-module-list': ('exams',),
    'course-module-detail': ('exams',),
    'dash-course': ('exams',),                  # the staff course tree: assessment placements
    'placement': ('exams',),
    'dashboard-student-profile': ('exams', 'student_notes', 'student_tracking'),
    'dashboard-stats': ('exams', 'online_sales', 'student_tracking'),
    'dashboard-overview': ('exams', 'online_sales', 'student_tracking'),   # order figures (§8.1 row 4)
    'dash-enrollment': ('online_sales',),       # the order an enrollment came from (owner decision, 2026-12-08)
    'dashboard-search': ('online_sales',),      # the orders section
    'my-overview': ('exams', 'student_tracking'),   # the student home: results; this/last week's sessions
    'course-lecture-search': ('lecture_chapters',),  # chapter titles only while lecture_chapters is ON
    'parent-dashboard': ('exams', 'student_notes', 'student_tracking'),
    # The bell lists note_shared items (no note text); flags PR 9 hides them while student_notes is OFF.
    'notification-list': ('student_notes',),
    'notification-read': ('student_notes',),
    'notification-read-all': ('student_notes',),
    'report-overview': ('exams', 'student_tracking'),
    'report-at-risk': ('exams', 'student_tracking'),
    'report-courses': ('exams', 'student_tracking'),
    'report-course-lectures': ('student_tracking',),
    'report-exams': ('exams',),                 # wholly exams: 404 without it
    'report-exam-time': ('exams',),             # wholly exams: 404 without it
    'report-integrity': ('student_tracking',),  # wholly student_tracking: 404 without it
    'report-idle': ('student_tracking',),       # wholly student_tracking: 404 without it
    'report-watch-time': ('student_tracking',), # wholly student_tracking: 404 without it
}

# §2.3 for the cross-module reads: a module listed here counts as ON (core/feature_entitlements.module_on, used by
# module_fields / module_items) only while its key AND this server flag are ON (owner decision, 2026-12-08, QUESTIONS
# flags PR 7 #2). `behavior_tracking` OFF stops the tracker, so behaviour figures would only be stale.
# Not listed on purpose: online_sales / `cart` — cart OFF means "buy one course at a time" (§2.3), online sales is
# still ON, so its reads (`in_cart`, order figures, the order an enrollment came from) stay; parent_portal /
# `parent_dashboard` — no other route reads parent_portal data (READS names none).
READS_SUB_SWITCH: dict[str, str] = {
    'student_tracking': 'behavior_tracking',
}

# Code outside any route that reads a module's data on purpose and keeps reading it while the module is OFF
# (owner decisions, 2026-12-08). Nothing here reaches a student or a customer's staff.
OPS_READS: dict[str, tuple[tuple[str, ...], str]] = {
    'observability.stats.business_stats': (('exams', 'online_sales', 'student_tracking'), 'ops metrics for the operator only'),
    'learning_report.figures.day_counts': (('exams', 'student_tracking'), 'the operator\'s daily learning document, counts only'),
    'learning_report.figures.month_state': (('ai_speaking', 'exams', 'online_sales', 'student_tracking'),
                                            'the operator\'s daily learning document, counts only'),
    'students.management.commands.backfill_approval': (('online_sales',), 'one-off data backfill'),
}


def owner_of_route(name: str) -> str | None:
    """The module key that owns route `name`, 'core', or None (unclassified)."""
    for key, m in MODULES.items():
        if name in m.routes:
            return key
    return 'core' if name in CORE_ROUTES else None


def owner_of_model(label: str) -> str | None:
    """The module key whose own tables include `label` ('app_label.ModelName'), or None (core or unknown)."""
    for key, m in MODULES.items():
        if label in m.models:
            return key
    return None
