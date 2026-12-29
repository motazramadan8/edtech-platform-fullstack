"""Feature-flag registry: the single list of every flag the platform knows.

Pure Python (no Django imports), so settings.py and scripts/flags.py can import it: `scripts/flags.py gen`
writes the frontend types, `scripts/flags.py check` is the CI check.

Rules (docs/FEATURE_FLAGS.md):
- A flag is named here before any code reads it. Unknown names are an error everywhere: in the runtime config
  file (startup error), in `requires_flag()` / `is_enabled()` (error at import / call) and in the CI check.
- NEW features default to OFF. Flags migrated from the old switches default to the behaviour the platform had
  before, so a server without a config file behaves exactly as it did.
- `apps` says who reads the flag: "backend" (Django enforces it), "student" (student app), "dashboard" (staff
  dashboard). Flags read by a frontend are exposed by GET /api/client-config/.
- Core code never names a client: per-client values live in that server's runtime config file only.
"""
from dataclasses import dataclass

APPS = ('backend', 'student', 'dashboard')


@dataclass(frozen=True)
class Flag:
    name: str
    description: str
    default: bool
    apps: tuple[str, ...]


_FLAGS = (
    Flag('content_protection',
         'Student app blocks ad blockers / download managers and blurs content when the window is unfocused; '
         'the backend refuses HLS key/playlist requests that do not come from the in-page player.',
         default=True, apps=('backend', 'student')),
    Flag('block_devtools',
         'Student app deters signed-in students and parents from opening browser DevTools (production builds only).',
         default=True, apps=('student',)),
    Flag('behavior_tracking',
         'Collect student behaviour events (sessions, page views, video play/pause) and show the staff Behaviour page. '
         'Off: the tracker does not start, /api/tracking/track/ and the staff behaviour API return 404.',
         default=True, apps=('backend', 'student', 'dashboard')),
    Flag('parent_dashboard',
         'Parent portal: parent login tab and /parent-dashboard in the student app, /api/parent/ in the backend.',
         default=True, apps=('backend', 'student')),
    Flag('cart',
         'Multi-course shopping cart (cart page, cart icon, "Add to cart"). Off: students buy one course at a time '
         'with "Buy now" (the backend keeps at most one course in the cart).',
         default=True, apps=('backend', 'student')),
    Flag('landing_new_year_promo',
         'New Year promotion pop-up on a client landing page that has one.',
         default=True, apps=('student',)),
    Flag('registration_track_school',
         'Self-registration for school (general secondary) students.',
         default=True, apps=('backend', 'student')),
    Flag('registration_track_ig',
         'Self-registration for IG / international students.',
         default=True, apps=('backend', 'student')),
    Flag('registration_track_adult',
         'Self-registration for adult learners.',
         default=True, apps=('backend', 'student')),
    Flag('ui_v2',
         'Student app: the redesigned screens (docs/design/redesign.md). Off: the current screens, unchanged. '
         'Chosen once above the shell and kept while a lecture or exam is open. The backend only reports it to the panel.',
         default=False, apps=('backend', 'student')),
    Flag('content_locks',
         'Exam locks: a teacher chooses which exam must be submitted (or passed) before chosen lectures, files, units or '
         'exams open. Off (default): lock rules are ignored, nothing is locked, the staff lock API answers 404 and the '
         'course builder shows no lock tab.',
         default=False, apps=('backend',)),
    Flag('pronunciation_reference',
         'Correct pronunciation and rhythm on Speaking questions: the teacher records the sentence, marks pauses and '
         'links, and notes how a word is said. Off (default): the guide API answers 404 and nothing is shown. Needs '
         'the signed feature ai_speaking.',
         default=False, apps=('backend', 'dashboard')),
    Flag('course_access_duration',
         'Time-limited course access (N days from approval, or a fixed end date) with staff extension and renewal. '
         'Off (default): every enrollment is lifetime, the duration fields and extend action are not offered.',
         default=False, apps=('backend',)),
    Flag('staff_ui_v2',
         'Staff dashboard: the redesigned screens (docs/design/redesign.md, phase 2). On by default (owner decision '
         '22 Dec 2026); a server can still set it to false in its client-config.json. Off: the previous screens. '
         'Kept while the lecture studio or the course builder is open. The backend only reports it to the panel.',
         default=True, apps=('backend', 'dashboard')),
)

REGISTRY: dict[str, Flag] = {f.name: f for f in _FLAGS}


def defaults() -> dict[str, bool]:
    return {f.name: f.default for f in _FLAGS}


def for_app(app: str) -> dict[str, Flag]:
    if app not in APPS:
        raise ValueError(f'unknown app {app!r}; expected one of {APPS}')
    return {f.name: f for f in _FLAGS if app in f.apps}


def _check_registry() -> None:
    for f in _FLAGS:
        if not f.name.isidentifier() or f.name != f.name.lower():
            raise ValueError(f'flag name {f.name!r} must be a lower_snake_case identifier')
        if not f.apps or any(a not in APPS for a in f.apps):
            raise ValueError(f'flag {f.name!r} has invalid apps {f.apps!r}')
        if not isinstance(f.default, bool):
            raise ValueError(f'flag {f.name!r} default must be a bool')
    if len(REGISTRY) != len(_FLAGS):
        raise ValueError('duplicate flag names in the registry')


_check_registry()
