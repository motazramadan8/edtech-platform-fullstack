"""Seed coverage: does every page and tab of the LOCAL demo show data? Run it after `seed_demo`.

    python manage.py seed_coverage

For each Probe in core/seed_coverage_map.py and each role that opens that page (every staff role, the main demo
student, their parent), it GETs the endpoint as that demo user (the real views, permissions and module gates)
and prints one line: page / tab -> endpoint -> count. A page whose answer is empty (or an error) is flagged, and
the command exits non-zero when any is. A probe whose module is OFF on this server is skipped, not flagged.

Read-only by intent (GETs only). Refuses to run with DEBUG=False or on a deployed stack (core/dev_seed.py).
"""
import re

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError

from core import feature_entitlements as fe
from core.dev_seed import refuse_in_production
from core.feature_flags import is_enabled
from core.management.commands import seed_demo as demo
from core.seed_coverage_map import PROBES

User = get_user_model()


def get_routes():
    """{route key: path} of every GET route that may list data: viewset actions other than `retrieve` keyed
    `<basename>:<action>`, and named APIViews / function views with a GET, keyed by URL name (the Django admin and
    unnamed routes left out). core/tests_seed_coverage.py checks each is in PROBES or EXEMPT. Limit: a GET route
    with no URL name escapes that check, so name every route."""
    from core.module_walkers import routes
    keys = {}
    for r in routes():
        if r.namespace.split(':')[0] == 'admin' or not r.name:
            continue
        actions = getattr(r.callback, 'actions', None)
        if actions is not None:
            action = actions.get('get')
            if not action or action == 'retrieve':
                continue
            key = f'{r.name}:{action}'
        else:
            cls = getattr(r.callback, 'cls', None) or getattr(r.callback, 'view_class', None)
            if cls is not None and not hasattr(cls, 'get'):
                continue
            key = r.name
        keys.setdefault(key, r.path)
    return keys


def dig(body, path):
    for part in path.split('.'):
        if isinstance(body, dict):
            body = body.get(part)
        elif isinstance(body, list) and part.isdigit() and int(part) < len(body):
            body = body[int(part)]
        else:
            return None
    return body


def size(value):
    """How much a value shows: items of a list / dict, a number itself, 1 for a non-empty string / true."""
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, (list, tuple, dict, str)):
        return len(value)
    if value is None:
        return 0
    try:
        return float(value)  # Decimal strings and the like
    except (TypeError, ValueError):
        return 1


def measure(body, probe):
    """(count, detail) of one answer: the probe's fields (each must be non-empty), else the list / `results`."""
    if probe.expect:
        bad = [f'{k}={dig(body, k)!r} (want {v!r})' for k, v in probe.expect if dig(body, k) != v]
        return (0 if bad else 1), ', '.join(bad) or ', '.join(f'{k}={v!r}' for k, v in probe.expect)
    if probe.fields:
        sizes = {f: size(dig(body, f)) for f in probe.fields}
        shown = ', '.join(f'{f}={_fmt(n)}' for f, n in sizes.items())
        return min(sizes.values()), shown
    if isinstance(body, list):
        return len(body), ''
    if isinstance(body, dict) and 'results' in body:
        return body.get('count', len(body['results'])) if body['results'] else 0, ''
    return size(body), ''


def _fmt(n):
    return f'{n:g}' if isinstance(n, float) else str(n)


class Coverage:
    """Walks the probes; `lines` and `empties` are the result (also used by core/tests_seed_coverage.py)."""

    def __init__(self):
        self.users = self._users()
        self.refs = self._refs()
        self.lines, self.empties, self.skipped = [], [], []

    def _users(self):
        by_phone = {u.phone_number: u for u in User.objects.filter(pk__in=demo.demo_user_ids())}
        users = {role: by_phone.get(ph) for ph, role, _n in demo.STAFF if ph != demo.INACTIVE_STAFF}
        users['student'] = by_phone.get(demo.MAIN_STUDENT)
        users['parent'] = by_phone.get(demo.MAIN_PARENT)
        missing = [r for r, u in users.items() if u is None]
        if missing:
            raise CommandError(f'No demo user for {", ".join(missing)}: run `manage.py seed_demo` first.')
        return users

    def _refs(self):
        from courses.models import Assessment, ContentPlacement, Course
        from vstream.models import VStreamVideo
        course = demo.Command.tracked(Course, title=demo.COURSES[0]['title'])
        if course is None:
            raise CommandError('The demo courses are missing: run `manage.py seed_demo` first.')
        units = list(ContentPlacement.objects.filter(course=course, module__isnull=False).order_by('order', 'id'))
        first_unit, unit = units[0].module_id, units[1].module_id
        unit_items = demo.Command._items(module_id=unit)
        first_items = demo.Command._items(module_id=first_unit)
        all_items = demo.Command._items(course=course)
        main = self.users['student']
        speaking_exam = demo.Command.tracked(Assessment, title=demo.SPEAKING_COURSE['exam'])
        speaking_course = demo.Command.tracked(Course, title=demo.SPEAKING_COURSE['title'])
        speaking_question = speaking_exam.assessment_questions.filter(
            question__question_type='SPEAKING').first() if speaking_exam else None
        ran_out = None   # the student whose speaking answer has no recording because the minutes ran out
        if speaking_exam:
            from courses.models import AssessmentAttempt
            for a in AssessmentAttempt.objects.filter(assessment=speaking_exam, user_id__in=demo.demo_user_ids()):
                if any(isinstance(r, dict) and (r.get('speaking') or {}).get('minutes_used_up') for r in a.answers or []):
                    ran_out = a.user_id
        return {
            'speaking_ran_out_student': ran_out or 0,
            'speaking_course': speaking_course.pk if speaking_course else 0,
            'speaking_assessment': speaking_exam.pk if speaking_exam else 0,
            'speaking_question': speaking_question.question_id if speaking_question else 0,
            'vstream_lecture': VStreamVideo.objects.filter(
                library_uuid='00000000-0000-4000-8000-00000000de30', attach_failures__gt=0)
            .values_list('target_lecture_id', flat=True).first() or 0,
            'course': course.pk,
            'module': unit,
            'lecture': next(o.pk for k, o in first_items if k == 'lecture'),
            'document': next(o.pk for k, o in all_items if k == 'document'),
            'quiz': next(o.pk for k, o in unit_items if k == 'quiz'),
            'assessment': demo.Command.tracked(Assessment, title=demo.COURSES[0]['final_exam'][0]).pk,
            'student': main.pk,
            'q': (main.full_name or '').split()[0] if main.full_name else main.phone_number,
        }

    def _client(self, user):
        from rest_framework.test import APIClient
        hosts = [h for h in settings.ALLOWED_HOSTS if h and h != '*' and not h.startswith('.')]
        client = APIClient(HTTP_HOST=hosts[0] if hosts else 'localhost')
        client.force_authenticate(user)
        return client

    def run(self):
        from django.test.utils import override_settings
        with override_settings(SPEAKING_DEMO=True):   # the demo has no reviewer service: canned minutes (speaking/client.py)
            return self._run()

    def _run(self):
        clients = {role: self._client(u) for role, u in self.users.items()}
        for probe in PROBES:
            url = re.sub(r'\{(\w+)\}', lambda m: str(self.refs[m.group(1)]), probe.url)
            if probe.feature and not fe.module_on(probe.feature):
                self.skipped.append(probe)
                self.lines.append(f'SKIP   {probe.page} -> {url} (module {probe.feature} is OFF here)')
                continue
            if probe.flag and not is_enabled(probe.flag):
                self.skipped.append(probe)
                self.lines.append(f'SKIP   {probe.page} -> {url} (flag {probe.flag} is off here)')
                continue
            for role in probe.roles:
                response = clients[role].get(url)
                if response.status_code != 200:
                    count, detail = 0, f'HTTP {response.status_code}'
                else:
                    count, detail = measure(response.json(), probe)
                ok = count > 0
                line = f'{"ok    " if ok else "EMPTY "} [{role}] {probe.page} -> {url} ({probe.route}) -> {_fmt(count)}'
                self.lines.append(line + (f'  [{detail}]' if detail else ''))
                if not ok:
                    self.empties.append((probe, role, detail))
        return self


class Command(BaseCommand):
    help = 'Check that every page and tab of the local demo shows data (run after seed_demo); non-zero on any empty.'

    def handle(self, *args, **o):
        refuse_in_production('seed_coverage')
        cov = Coverage().run()
        for line in cov.lines:
            self.stdout.write(line)
        checked = sum(len(p.roles) for p in PROBES if p not in cov.skipped)
        self.stdout.write(f'\n{checked} page/tab checks, {len(cov.empties)} empty, {len(cov.skipped)} skipped (module OFF).')
        if cov.empties:
            raise CommandError('Empty pages / tabs: ' + '; '.join(f'[{r}] {p.page}' for p, r, _d in cov.empties)
                               + '. Seed them in seed_demo (same PR as the feature).')
        self.stdout.write(self.style.SUCCESS('Seed coverage: every page and tab shows data.'))
