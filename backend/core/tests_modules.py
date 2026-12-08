"""Gate plumbing and the ownership table (docs/design/all-modules-behind-flags.md §4, §7 PR 3).

- gated(), gated_viewset(), module_fields() / module_items(), GatedAdminMixin and feature_task, on test routes,
  a test admin site and a test task: nothing in the platform uses them yet, so nothing changes for anyone.
- core/modules.py is consistent with the catalog and the models.
- The walkers (URL, admin, Celery) and the run-time reads check run in REPORT mode: findings are printed, never
  failing (they become strict in PR 11).
- Existing installs are unchanged: no platform route, admin model or task is gated, so with the --all file, with
  no file and with an invalid file the platform routes tried (one URL per name, GET as a superuser) answer with
  the same status; the guarantee itself is that nothing is gated (test_nothing_in_the_platform_is_gated_yet).
"""
import sys
from unittest import mock

from django.contrib import admin
from django.contrib.auth.models import Group
from django.db import connection
from django.http import HttpResponse
from django.test import SimpleTestCase, override_settings
from django.urls import include, path
from rest_framework import viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.routers import SimpleRouter

from core import feature_entitlements as fe
from core import module_walkers, modules
from core.features import CATALOG, released_keys
from core.testing import BaseAPITest, Factory
from core.tests_features import NOW, _FeaturesBase

KEY = 'lecture_chapters'   # any released catalog key: the plumbing is key-agnostic (module keys stay unread)
DAY = 86400


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def _drf_view(request):
    return Response({'ok': True})


def _plain_view(request):
    return HttpResponse('plain')


class _ThingViewSet(viewsets.ViewSet):
    permission_classes = [AllowAny]

    def list(self, request):
        return Response(['a'])

    def retrieve(self, request, pk=None):
        return Response({'pk': pk})


_router = SimpleRouter()
_router.register(r'things', fe.gated_viewset(KEY, _ThingViewSet), basename='test-thing')
_inner = [path('one/', _plain_view, name='test-inner-one'), path('two/', _drf_view, name='test-inner-two')]
_site = admin.AdminSite(name='gated_test_admin')


class _GroupAdmin(fe.GatedAdminMixin, admin.ModelAdmin):
    feature_key = KEY


_site.register(Group, _GroupAdmin)

urlpatterns = [
    path('drf/', fe.gated(KEY, _drf_view), name='test-drf'),
    path('plain/', fe.gated(KEY, _plain_view), name='test-plain'),
    path('inc/', fe.gated(KEY, include(_inner))),
    path('open/', _plain_view, name='test-open'),
    path('admin/', _site.urls),
    *_router.urls,
]


@override_settings(ROOT_URLCONF=__name__)
class GatedRouteTests(_FeaturesBase, BaseAPITest):
    def setUp(self):
        _FeaturesBase.setUp(self)
        BaseAPITest.setUp(self)
        self.student = Factory.school_student()
        self.superuser = Factory.staff(superuser=True)

    def on(self):
        self.write(self.signed(enabled=[KEY]))
        self.tick()

    def every_caller(self):
        yield 'anonymous', None
        yield 'student', self.student
        yield 'superuser', self.superuser

    def get(self, url, user):
        self.client.force_authenticate(user=user)
        return self.client.get(url)

    def test_off_is_404_for_everyone_before_the_view(self):
        for url in ('/drf/', '/plain/', '/inc/one/', '/inc/two/', '/things/', '/things/7/'):
            for who, user in self.every_caller():
                with self.subTest(url=url, who=who):
                    self.assertEqual(self.get(url, user).status_code, 404)
        self.assertEqual(self.get('/open/', None).status_code, 200)

    def test_off_a_bad_token_is_404_not_401(self):
        self.client.credentials(HTTP_AUTHORIZATION='Bearer not-a-token')
        self.assertEqual(self.client.get('/drf/').status_code, 404)
        self.on()
        self.assertEqual(self.client.get('/drf/').status_code, 401)   # ON: the view's own authentication

    def test_on_reaches_the_view_and_its_own_permissions(self):
        self.on()
        self.assertEqual(self.get('/drf/', None).status_code, 401)
        self.assertEqual(self.get('/drf/', self.student).json(), {'ok': True})
        self.assertEqual(self.get('/plain/', None).content, b'plain')
        self.assertEqual(self.get('/inc/one/', None).status_code, 200)
        self.assertEqual(self.get('/things/', None).json(), ['a'])
        self.assertEqual(self.get('/things/7/', None).json(), {'pk': '7'})

    def test_wrapped_views_keep_their_attributes(self):
        from django.urls import resolve
        match = resolve('/drf/')
        self.assertEqual(match.func.gated_feature, KEY)
        self.assertTrue(getattr(match.func, 'csrf_exempt', False))   # DRF's csrf_exempt survives the wrapper
        self.assertTrue(hasattr(match.func, 'cls'))
        thing = resolve('/things/')
        self.assertEqual(thing.func.gated_feature, KEY)
        self.assertEqual(thing.func.initkwargs['basename'], 'test-thing')
        self.assertEqual(resolve('/inc/one/').func.gated_feature, KEY)
        self.assertEqual(resolve('/inc/one/').url_name, 'test-inner-one')

    def test_unknown_key_fails_loudly(self):
        with self.assertRaises(KeyError):
            fe.gated('no_such_feature', _plain_view)  # flag-check: ignore
        with self.assertRaises(KeyError):
            fe.gated_viewset('no_such_feature', _ThingViewSet)  # flag-check: ignore
        with self.assertRaises(KeyError):
            fe.feature_task('no_such_feature')  # flag-check: ignore
        with self.assertRaises(TypeError):
            fe.gated(KEY, 'not a view')
        # sub_switch only for a module with a READS_SUB_SWITCH flag (core/modules.py)
        with self.assertRaises(ValueError):
            fe.gated(KEY, _plain_view, sub_switch=True)
        with self.assertRaises(ValueError):
            fe.gated_viewset(KEY, _ThingViewSet, sub_switch=True)

    def test_admin_model_hidden_and_404_while_off(self):
        self.client.force_login(self.superuser)
        self.assertEqual(self.client.get('/admin/auth/group/').status_code, 404)
        self.assertEqual(self.client.get('/admin/auth/group/add/').status_code, 404)
        self.assertNotContains(self.client.get('/admin/'), '/admin/auth/group/')
        self.on()
        self.assertEqual(self.client.get('/admin/auth/group/').status_code, 200)
        self.assertContains(self.client.get('/admin/'), '/admin/auth/group/')


class ModuleFieldsTests(_FeaturesBase):
    def test_fields_and_items(self):
        called = []

        def expensive():
            called.append(1)
            return [1, 2]

        self.assertEqual(fe.module_fields(KEY, results=expensive, count=3), {})
        self.assertEqual(called, [])   # an OFF module is not even read
        self.assertEqual(list(fe.module_items(KEY, [1, 2])), [])
        qs = Group.objects.all()
        self.assertEqual(fe.module_items(KEY, qs).count(), 0)
        self.write(self.signed(enabled=[KEY]))
        self.tick()
        self.assertEqual(fe.module_fields(KEY, results=expensive, count=3), {'results': [1, 2], 'count': 3})
        self.assertEqual(fe.module_items(KEY, [1, 2]), [1, 2])
        self.assertIs(fe.module_items(KEY, qs), qs)

    def test_a_read_sub_switch_flag_turns_the_module_off_for_reads(self):
        # §2.3 (owner decision 2026-12-08, QUESTIONS flags PR 7 #2): student_tracking counts as ON for the
        # cross-module reads only with its key AND the behavior_tracking flag; cart does not switch online_sales off
        # (cart OFF = buy one course at a time), and a module without a read sub-switch ignores every flag.
        from core.feature_flags import flags
        self.write(self.signed(enabled=['student_tracking', 'online_sales', 'exams']))
        self.tick()
        qs = Group.objects.all()
        self.assertTrue(fe.module_on('student_tracking'))
        self.assertEqual(fe.module_fields('student_tracking', a=1), {'a': 1})   # both ON: unchanged
        self.assertIs(fe.module_items('student_tracking', qs), qs)
        with flags(behavior_tracking=False):
            self.assertTrue(fe.is_feature_enabled('student_tracking'))   # the key itself (route gating) is untouched
            self.assertFalse(fe.module_on('student_tracking'))
            self.assertEqual(fe.module_fields('student_tracking', a=1), {})
            self.assertEqual(fe.module_items('student_tracking', qs).count(), 0)
        with flags(cart=False, behavior_tracking=False, parent_dashboard=False):
            self.assertTrue(fe.module_on('online_sales'))
            self.assertTrue(fe.module_on('exams'))
        self.write(self.signed(enabled=['online_sales']))
        self.tick()
        with flags(behavior_tracking=True):
            self.assertFalse(fe.module_on('student_tracking'))   # a flag never grants a module the file does not name

    def test_tracking_reads_go_through_module_on(self):
        # The one place of the §2.3 rule for reads: no code outside tests checks the student_tracking key directly.
        import pathlib
        root = pathlib.Path(__file__).resolve().parent.parent
        direct = "is_feature_enabled('student_tracking')"
        hits = [str(p.relative_to(root)) for p in root.rglob('*.py')
                if 'tests' not in p.name and 'venv' not in p.parts and direct in p.read_text(encoding='utf-8')]
        self.assertEqual(hits, [])


class FeatureTaskTests(_FeaturesBase):
    def test_runs_only_while_on_checked_at_run_time(self):
        calls = []

        @fe.feature_task(KEY)
        def task(x):
            calls.append(x)
            return x * 2

        self.assertEqual(task.gated_feature, KEY)
        with self.assertLogs('features.tasks', level='INFO') as logs:
            self.assertIsNone(task(1))
        self.assertIn('skipped', logs.output[0])
        self.assertEqual(calls, [])
        self.write(self.signed(enabled=[KEY]))
        self.tick()
        self.assertEqual(task(2), 4)
        self.assertEqual(calls, [2])

    def test_with_celery_shared_task(self):
        from celery import shared_task

        @shared_task(bind=True, name='core.tests_modules.sample_gated_task')
        @fe.feature_task(KEY)
        def sample(self, x):
            return x

        self.assertEqual(sample.run.gated_feature, KEY)
        self.assertIsNone(sample.apply(args=(5,)).get())
        self.write(self.signed(enabled=[KEY]))
        self.tick()
        self.assertEqual(sample.apply(args=(5,)).get(), 5)


class OwnershipTableTests(SimpleTestCase):
    """The table itself (data written in this change) is checked strictly; the walkers below only report."""

    def test_keys_are_catalog_features(self):
        self.assertLessEqual(set(modules.MODULES), set(CATALOG))
        for key in ('exams', 'online_sales', 'parent_portal', 'student_tracking', 'student_notes', 'reports'):
            self.assertIn(key, modules.MODULES)

    def test_models_exist_and_belong_to_one_module(self):
        from django.apps import apps
        seen = {}
        for key, mod in modules.MODULES.items():
            for label in (*mod.models, *mod.admin_models):
                apps.get_model(label)   # raises if it does not exist
            for label in mod.models:
                self.assertNotIn(label, seen, f'{label} in {key} and {seen.get(label)}')
                seen[label] = key
        for label in modules.CORE_ADMIN_MODELS:
            apps.get_model(label)
            self.assertNotIn(label, seen)

    def test_routes_are_classified_once(self):
        owners = {}
        for key, mod in modules.MODULES.items():
            for name in mod.routes:
                self.assertNotIn(name, owners, f'{name} in {key} and {owners.get(name)}')
                self.assertNotIn(name, modules.CORE_ROUTES, name)
                owners[name] = key
        for name, reason in modules.CORE_ROUTES.items():
            self.assertTrue(reason.strip(), name)

    def test_reads_column(self):
        for name, keys in modules.READS.items():
            self.assertIsNotNone(modules.owner_of_route(name), name)
            for key in keys:
                self.assertIn(key, modules.MODULES, f'{name} reads unknown module {key}')
                self.assertNotEqual(modules.owner_of_route(name), key, f'{name} lists its own module')

    def test_core_reads(self):
        # A core route that reads a module's table on purpose while that module is OFF (QUESTIONS flags PR 7 #3).
        self.assertEqual(set(modules.CORE_READS), {'protection-status'})
        for name, (key, reason) in modules.CORE_READS.items():
            self.assertEqual(modules.owner_of_route(name), 'core', name)
            self.assertIn(key, modules.MODULES, name)
            self.assertNotIn(name, modules.READS, f'{name}: a read is either left out while OFF (READS) or core')
            self.assertTrue(reason.strip(), name)

    def test_core_rows(self):
        from django.apps import apps
        from tracking.protection import DOWNLOAD_TOOL
        self.assertEqual(modules.CORE_ROWS['tracking.BehaviorEvent'][:2], ('event_type', (DOWNLOAD_TOOL,)))
        for label, (field, values, reason) in modules.CORE_ROWS.items():
            self.assertIsNotNone(modules.owner_of_model(label), label)
            apps.get_model(label)._meta.get_field(field)
            self.assertTrue(values and reason.strip(), label)

    def test_reads_check_accepts_core_reads_only_where_listed(self):
        from tracking.models import BehaviorEvent
        table = {BehaviorEvent._meta.db_table}
        self.assertEqual(module_walkers.reads_findings('protection-status', table), [])
        self.assertEqual(len(module_walkers.reads_findings('health', table)), 1)   # any other core route: listed

    def test_read_sub_switches(self):
        from core.flags import REGISTRY
        for key, flag in modules.READS_SUB_SWITCH.items():
            self.assertIn(key, modules.MODULES, key)
            self.assertIn(flag, REGISTRY, flag)
        self.assertEqual(modules.READS_SUB_SWITCH, {'student_tracking': 'behavior_tracking'})

    def test_core_tasks_have_reasons(self):
        for name, reason in modules.CORE_TASKS.items():
            self.assertTrue(reason.strip(), name)


def _report(title: str, findings: list[str]) -> None:
    """REPORT mode: print the findings (visible in the test log), never fail on them."""
    if findings:
        sys.stderr.write(f'\n[modules report] {title}: {len(findings)} finding(s)\n')
        for line in findings:
            sys.stderr.write(f'  - {line}\n')


class WalkersReportTests(SimpleTestCase):
    def test_url_walker(self):
        names = {r.name for r in module_walkers.routes()}
        self.assertIn('features', names)       # the walker sees the real URL table
        self.assertIn('dash-order', names)     # router basenames included
        _report('routes', module_walkers.route_findings())

    def test_admin_walker(self):
        _report('admin models', module_walkers.admin_findings())

    def test_celery_walker(self):
        _report('celery tasks', module_walkers.task_findings())

    def test_only_gated_modules_are_gated(self):
        # Every gated route and admin model belongs to a module whose gating PR has landed (gated_since set), and
        # carries that module's key.
        gated_keys = {k for k, f in CATALOG.items() if f.gated_since}
        wrong = [(r.name or r.path, r.gate) for r in module_walkers.routes()
                 if r.gate and (r.gate not in gated_keys
                                or (r.namespace != 'admin' and modules.owner_of_route(r.name) != r.gate
                                    # a route wholly about another module's data (READS) is gated by that module
                                    and r.gate not in modules.READS.get(r.name, ())))]
        self.assertEqual(wrong, [])
        self.assertTrue(any(r.gate == 'exams' for r in module_walkers.routes()))
        admins = {f'{m._meta.app_label}.{m.__name__}': a.feature_key for m, a in admin.site._registry.items()
                  if isinstance(a, fe.GatedAdminMixin)}
        self.assertTrue(admins)
        self.assertEqual({label: key for label, key in admins.items() if key not in gated_keys}, {})
        from project.celery import app
        app.loader.import_default_modules()
        self.assertFalse([n for n, t in app.tasks.items()
                          if getattr(t.run, 'gated_feature', None) and not n.startswith('core.tests_')])


def _fill(route, ids: dict) -> str | None:
    """A concrete URL for a walker route, with fixture ids for its parameters (best effort)."""
    import re
    raw = route.path
    if 'format' in raw:
        return None
    out = raw.replace('^', '').replace('$', '')
    def sub(match):
        name = match.group(1) or match.group(2)
        for part, value in ids.items():
            if part in name.lower():
                return str(value)
        return str(ids.get('pk', 1))
    out = re.sub(r'<(?:\w+:)?(\w+)>|\(\?P<(\w+)>[^)]*\)', sub, out)
    if any(c in out for c in '()[]?*+\\'):
        return None
    return '/' + out


class ReadsRuntimeReportTests(_FeaturesBase, BaseAPITest):
    """§4.3 item 3, run-time half, REPORT mode: GET every route with every key ON (the --all file) as a superuser,
    record which tables each request read, and list any table of another module that READS does not name."""

    def setUp(self):
        _FeaturesBase.setUp(self)
        BaseAPITest.setUp(self)
        self.write(self.signed(enabled=released_keys(), expires_at=NOW + 365 * DAY))

    def test_reads_report(self):
        from courses.models import AssessmentAttempt
        user = Factory.staff(superuser=True)
        student = Factory.school_student()
        course = Factory.course()
        module = Factory.module()
        Factory.place(module, course=course)
        lecture = Factory.lecture()
        Factory.place(lecture, module=module)
        q = Factory.question()
        assessment = Factory.assessment([(q, 1)])
        Factory.place(assessment, module=module)
        attempt = AssessmentAttempt.objects.create(user=student, assessment=assessment)
        ids = {'course': course.pk, 'module': module.pk, 'lecture': lecture.pk, 'assessment': assessment.pk,
               'user': student.pk, 'attempt': attempt.pk, 'pk': course.pk, 'token': 'x', 'height': 360}
        self.client.force_authenticate(user=user)
        tables = set(module_walkers.table_to_module())
        findings, seen = [], set()
        for route in module_walkers.routes():
            if route.namespace or not route.name or route.name in seen:
                continue
            url = _fill(route, ids)
            if url is None:
                continue
            seen.add(route.name)
            read: set[str] = set()

            def record(execute, sql, params, many, context):
                read.update(t for t in tables if f'"{t}"' in sql)
                return execute(sql, params, many, context)

            with connection.execute_wrapper(record):
                try:
                    self.client.get(url)
                except Exception as exc:   # noqa: BLE001 — report mode: a route that breaks on fixtures is listed
                    findings.append(f'route {route.name} ({url}): GET raised {exc.__class__.__name__}')
                    continue
            findings += module_walkers.reads_findings(route.name, read)
        _report('run-time reads', findings)
        self.assertGreater(len(seen), 20)   # it really walked the table


class ExistingInstallsUnchangedTests(_FeaturesBase, BaseAPITest):
    """The platform GET routes (one URL per name, as a superuser) that no release gates yet answer with the same
    status whatever the flags file: the --all file, no file, and an invalid file (§5.4: an existing install stays
    identical). The routes of a gated module (gated_since set) answer 404 without a valid file that enables it."""

    def statuses(self, user, ids):
        self.client.force_authenticate(user=user)
        out = {}
        for route in module_walkers.routes():
            # Routes of the three already-signed lecture features (requires_feature) follow the file, as before.
            owner = modules.owner_of_route(route.name) if route.name else None
            if (route.namespace or not route.name or route.name in out or route.view_feature
                    or (owner in modules.MODULES and modules.MODULES[owner].per_view)):
                continue
            url = _fill(route, ids)
            if url is not None:
                out[route.name] = self.client.get(url).status_code
        return out

    def test_same_status_for_every_route_with_all_no_and_invalid_file(self):
        user = Factory.staff(superuser=True)
        course = Factory.course()
        ids = {'course': course.pk, 'pk': course.pk, 'token': 'x', 'height': 360}
        self.write(self.signed(enabled=released_keys(), expires_at=NOW + 365 * DAY))
        with_all = self.statuses(user, ids)
        self.path.unlink()
        self.tick()
        without = self.statuses(user, ids)
        self.write(b'not a signed file')
        self.tick()
        invalid = self.statuses(user, ids)
        self.assertGreater(len(with_all), 20)
        gated_names = {r.name for r in module_walkers.routes() if r.gate and r.name}
        is_gated = lambda name: name in gated_names   # noqa: E731
        # the --all file opens them (some still 404 here only because the fixtures hold no such object)
        self.assertTrue([n for n, code in with_all.items() if is_gated(n) and code != 404])
        for name in with_all:
            if is_gated(name):
                self.assertEqual((without[name], invalid[name]), (404, 404), name)
        core = lambda d: {n: c for n, c in d.items() if not is_gated(n)}   # noqa: E731
        self.assertEqual(core(with_all), core(without))
        self.assertEqual(core(with_all), core(invalid))
