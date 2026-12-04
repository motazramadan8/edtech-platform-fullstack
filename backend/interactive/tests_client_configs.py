"""Every existing client keeps today's site with this code: its production config enables none of the new
features, so every interactive / studio endpoint answers 404.

No flag is patched here: the real signed-flags check (core.feature_entitlements) runs with what the repository
gives production. The clients are read from clients/ (core never names one).
"""
import json
import re
from pathlib import Path

from django.conf import settings
from django.test import override_settings

from core import feature_entitlements as fe
from core.client_config import ClientConfigError, validate
from core.features import CATALOG
from core.testing import BaseAPITest, Factory
from payments.models import Enrollment

from .models import LectureChapter, LectureCheckpoint

REPO = Path(settings.BASE_DIR).parent
NEW = ('interactive_questions', 'lecture_chapters', 'lecture_studio')


def client_slugs():
    return sorted(p.name for p in (REPO / 'clients').iterdir()
                  if p.is_dir() and not p.name.startswith('_') and (p / 'brand.ts').exists())


def production_backend_env() -> str:
    """The backend service's environment in the production compose file and the production env template."""
    return ((REPO / 'docker-compose.prod.yml').read_text(encoding='utf-8')
            + (REPO / 'backend' / '.env.prod.example').read_text(encoding='utf-8'))


class ClientConfigsKeepNewFeaturesOffTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        fe.reset_cache()
        self.superuser = Factory.staff(superuser=True)
        self.student = Factory.school_student()
        course = Factory.course(price='0')
        Enrollment.objects.create(user=self.student, course=course)
        self.lecture = Factory.lecture(duration_seconds=600, created_by=self.superuser)
        Factory.place(self.lecture, course=course)
        q = Factory.question('MCQ', correct=(0,))
        self.cp = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=30, question=q)
        LectureChapter.objects.create(lecture=self.lecture, title='Intro', start_seconds=0)
        L = f'/api/dashboard/studio/lectures/{self.lecture.pk}'
        S = f'/api/courses/{course.pk}/lectures/{self.lecture.pk}'
        self.staff_urls = [
            ('post', '/api/dashboard/studio/lectures/'), ('get', f'{L}/'), ('patch', f'{L}/'),
            ('post', f'{L}/upload/'), ('post', f'{L}/upload/file/'), ('get', f'{L}/status/'),
            ('post', f'{L}/duration/'), ('get', f'{L}/chapters/'), ('put', f'{L}/chapters/'),
            ('get', f'{L}/checkpoints/'), ('post', f'{L}/checkpoints/'), ('patch', f'{L}/checkpoints/{self.cp.pk}/'),
            ('delete', f'{L}/checkpoints/{self.cp.pk}/'),
            ('get', f'/api/dashboard/interactive/lectures/{self.lecture.pk}/results/'),
            ('get', f'/api/dashboard/interactive/students/{self.student.pk}/results/'),
        ]
        self.student_urls = [('get', f'{S}/chapters/'), ('get', f'{S}/checkpoints/'),
                             ('post', f'{S}/checkpoints/{self.cp.pk}/answer/'),
                             ('get', '/api/interactive/me/results/')]
        self.lecture_url = f'/api/courses/{course.pk}/lectures/{self.lecture.pk}/'

    def tearDown(self):
        fe.reset_cache()
        super().tearDown()

    def assert_all_404(self):
        self.assertEqual(fe.enabled_features() & set(NEW), frozenset())
        for user, urls in ((self.superuser, self.staff_urls), (self.student, self.student_urls)):
            self.client.force_authenticate(user)
            for method, url in urls:
                with self.subTest(slug=settings.CLIENT['SLUG'], method=method, url=url):
                    self.assertEqual(getattr(self.client, method)(url, {}, format='json').status_code, 404)
        self.client.force_authenticate(self.student)
        self.assertEqual(self.client.get(self.lecture_url).status_code, 200)   # the lecture page itself still works
        self.assertEqual(self.client.get('/api/features/').json(), [])         # the apps hide every new screen

    def test_production_config_gives_no_signed_flags_file(self):
        env = production_backend_env()
        self.assertIsNone(re.search(r'^\s*FEATURES_(FILE_PATH|PUBLIC_KEY)\s*[:=]', env, re.M),
                          'production now configures a signed flags file: re-check every client before merging')

    def test_the_running_settings_client_with_the_production_config(self):
        with override_settings(FEATURES_FILE_PATH='', FEATURES_PUBLIC_KEY='', DEBUG=False):
            self.assert_all_404()

    def test_every_client_with_its_production_config(self):
        slugs = client_slugs()
        self.assertGreaterEqual(len(slugs), 1)
        for slug in slugs:
            with override_settings(CLIENT={**settings.CLIENT, 'SLUG': slug}, FEATURES_FILE_PATH='',
                                   FEATURES_PUBLIC_KEY='', DEBUG=False):
                self.assert_all_404()

    def test_the_runtime_client_config_cannot_switch_them_on(self):
        example = json.loads((REPO / 'deploy' / 'client-config.example.json').read_text(encoding='utf-8'))
        flags, _ = validate(example)
        self.assertFalse(set(flags) & set(NEW))
        for key in NEW:
            self.assertIn(key, CATALOG)
            with self.subTest(key=key), self.assertRaises(ClientConfigError):
                validate({**example, 'flags': {**example['flags'], key: True}})
