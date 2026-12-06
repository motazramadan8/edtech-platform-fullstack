"""Every existing client keeps today's site with this code: its production config enables none of the new
features, so every interactive / studio endpoint answers 404.

No flag is patched here: the real signed-flags check (core.feature_entitlements) runs with what the repository
gives production. The clients are read from clients/ (core never names one).
"""
import json
import re
import tempfile
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from django.conf import settings
from django.test import override_settings

from core import feature_entitlements as fe
from core import feature_file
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


def production_compose() -> str:
    return (REPO / 'docker-compose.prod.yml').read_text(encoding='utf-8')


def production_env_template() -> str:
    return (REPO / 'backend' / '.env.prod.example').read_text(encoding='utf-8')


def production_features_file_path() -> str:
    """FEATURES_FILE_PATH as the production compose file sets it for the backend containers."""
    found = re.findall(r'^\s*FEATURES_FILE_PATH:\s*(\S+)\s*$', production_compose(), re.M)
    assert len(found) == 1, found
    return found[0]


class NoFileOnTheServer:
    """The production settings on a server with no signed file (every server today): FEATURES_FILE_PATH points
    into the mounted directory, which is empty (compose creates it when the host has none), and the public key
    is whatever the env file says (the template leaves it empty; a server may already have it)."""

    def __init__(self, public_key: str = ''):
        self.public_key = public_key

    def __enter__(self):
        self.tmp = tempfile.TemporaryDirectory()
        mount = Path(self.tmp.name) / 'features'   # stands for the container's /run/edtech/features
        mount.mkdir()
        container_path = production_features_file_path()
        self.override = override_settings(FEATURES_FILE_PATH=str(mount / Path(container_path).name),
                                          FEATURES_PUBLIC_KEY=self.public_key, DEBUG=False)
        self.override.enable()
        return self

    def __exit__(self, *exc):
        self.override.disable()
        self.tmp.cleanup()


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
            ('delete', f'{L}/checkpoints/{self.cp.pk}/'), ('post', f'{L}/publish/'),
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

    def test_production_config_reads_the_file_from_a_read_only_directory_mount(self):
        compose = production_compose()
        path = production_features_file_path()
        self.assertEqual(path, '/run/edtech/features/features.json')
        # django and worker both mount the host directory read-only at the file's directory
        mounts = re.findall(r'^\s*-\s*\$\{FEATURES_DIR:-/etc/edtech/features\}:/run/edtech/features:ro\s*$', compose, re.M)
        self.assertEqual(len(mounts), 2, 'django and worker must both mount the features directory read-only')
        # the template ships no public key (empty = every signed feature OFF) and never the path
        self.assertRegex(production_env_template(), r'(?m)^FEATURES_PUBLIC_KEY=$')
        self.assertIsNone(re.search(r'(?m)^\s*FEATURES_FILE_PATH\s*=', production_env_template()))

    def test_the_running_settings_client_with_the_production_config(self):
        with NoFileOnTheServer():
            self.assert_all_404()

    def test_a_public_key_without_a_file_changes_nothing(self):
        public_key = feature_file.public_key_text(Ed25519PrivateKey.generate().public_key())   # throwaway
        with NoFileOnTheServer(public_key=public_key):
            self.assert_all_404()

    def test_every_client_with_its_production_config(self):
        slugs = client_slugs()
        self.assertGreaterEqual(len(slugs), 1)
        for slug in slugs:
            with override_settings(CLIENT={**settings.CLIENT, 'SLUG': slug}), NoFileOnTheServer():
                self.assert_all_404()

    def test_the_runtime_client_config_cannot_switch_them_on(self):
        example = json.loads((REPO / 'deploy' / 'client-config.example.json').read_text(encoding='utf-8'))
        flags, _ = validate(example)
        self.assertFalse(set(flags) & set(NEW))
        for key in NEW:
            self.assertIn(key, CATALOG)
            with self.subTest(key=key), self.assertRaises(ClientConfigError):
                validate({**example, 'flags': {**example['flags'], key: True}})
