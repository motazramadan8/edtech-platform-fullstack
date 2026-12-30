"""The seed coverage map (core/seed_coverage_map.py) covers every GET route that can list data: a new list or
aggregate endpoint fails here until it has a Probe (and its seed in seed_demo) or an EXEMPT reason, as
core/tests_modules.py does for core/modules.py. The seeded run itself is in core/tests_seed_demo.py."""
import re

from django.test import SimpleTestCase

from core import features
from core.management.commands.seed_coverage import get_routes
from core.seed_coverage_map import EXEMPT, PROBES

ROLES = {'Owner', 'Administrator', 'Content Manager', 'Teacher', 'Student Affairs', 'Sales', 'student', 'parent'}
PLACEHOLDERS = {'speaking_course', 'speaking_assessment', 'speaking_question', 'speaking_ran_out_student', 'vstream_lecture', 'course', 'module', 'lecture', 'document', 'quiz', 'assessment', 'student', 'q'}


class SeedCoverageMapTests(SimpleTestCase):
    def test_every_get_route_has_a_probe_or_an_exempt_reason(self):
        mapped = {p.route for p in PROBES}
        missing = sorted(k for k in get_routes() if k not in mapped and k not in EXEMPT)
        self.assertEqual(missing, [], 'GET routes with no page in core/seed_coverage_map.py: add a Probe (and seed '
                                      'its data in seed_demo) or an EXEMPT reason')

    def test_no_stale_entries(self):
        routes = get_routes()
        self.assertEqual(sorted({p.route for p in PROBES} - set(routes)), [])
        self.assertEqual(sorted(set(EXEMPT) - set(routes)), [])
        self.assertEqual(sorted({p.route for p in PROBES} & set(EXEMPT)), [], 'a route is either probed or exempt')

    def test_probes_are_well_formed(self):
        pages = set()
        for p in PROBES:
            self.assertTrue(p.page.startswith(('staff ', 'student ', 'parent ')), p.page)
            self.assertTrue(p.url.startswith('/api/'), p.url)
            self.assertLessEqual(set(re.findall(r'\{(\w+)\}', p.url)), PLACEHOLDERS, p.url)
            self.assertTrue(p.roles and set(p.roles) <= ROLES, p.page)
            self.assertNotIn(p.page, pages, 'page / tab names are unique')
            pages.add(p.page)
            if p.feature:
                self.assertIn(p.feature, features.CATALOG, p.page)
        for key, reason in EXEMPT.items():
            self.assertTrue(reason.strip(), key)
