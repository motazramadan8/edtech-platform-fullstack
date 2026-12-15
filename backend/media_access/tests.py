import io
import os
import subprocess
import sys
import time
from pathlib import Path

from rest_framework.exceptions import ValidationError
from django.core import signing
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, SimpleTestCase, override_settings
from PIL import Image

from courses import hls

from .signing import SALT, load_token
from .validators import validate_image_upload


def _image_bytes(fmt):
    buf = io.BytesIO()
    Image.new('RGB', (4, 4), (200, 30, 30)).save(buf, format=fmt)
    return buf.getvalue()


class ImageUploadFormatsTests(SimpleTestCase):
    """validate_image_upload only lets accepted formats reach a Pillow decoder."""

    def test_accepted_formats_pass(self):
        for fmt, mime in (('PNG', 'image/png'), ('JPEG', 'image/jpeg'), ('WEBP', 'image/webp'), ('GIF', 'image/gif')):
            with self.subTest(fmt=fmt):
                f = SimpleUploadedFile(f'a.{fmt.lower()}', _image_bytes(fmt))
                self.assertEqual(validate_image_upload(f), mime)
                self.assertEqual(f.tell(), 0, 'the file position is restored for the next reader')

    def test_other_formats_are_refused_before_decoding(self):
        for fmt in ('TIFF', 'BMP', 'PPM'):
            with self.subTest(fmt=fmt):
                with self.assertRaises(ValidationError):
                    validate_image_upload(SimpleUploadedFile('a.png', _image_bytes(fmt)))

    def test_non_image_is_refused(self):
        with self.assertRaises(ValidationError):
            validate_image_upload(SimpleUploadedFile('a.png', b'not an image at all'))


class SignedUrlLifetimeBoundsTests(SimpleTestCase):
    """PR 174 review: both signed-media lifetimes lie between 60 s and 24 h, checked when Django starts."""

    def _start(self, **env):
        clean = {k: v for k, v in os.environ.items() if not k.startswith('MEDIA_')}
        clean.update({'DJANGO_SETTINGS_MODULE': 'project.settings', 'DEBUG': 'True',
                      'SECRET_KEY': 'test-only-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMN', **env})
        code = 'import django; django.setup(); from django.conf import settings; ' \
               'print(settings.MEDIA_SIGNED_URL_TTL, settings.MEDIA_VIDEO_SIGNED_URL_TTL)'
        return subprocess.run([sys.executable, '-c', code], cwd=Path(__file__).resolve().parent.parent,
                              env=clean, capture_output=True, text=True, timeout=120)

    def test_defaults_and_the_bounds_themselves_start(self):
        r = self._start()
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn('900 3600', r.stdout)
        r = self._start(MEDIA_SIGNED_URL_TTL='60', MEDIA_VIDEO_SIGNED_URL_TTL='86400')
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn('60 86400', r.stdout)

    def test_an_empty_value_means_the_default(self):
        r = self._start(MEDIA_SIGNED_URL_TTL='', MEDIA_VIDEO_SIGNED_URL_TTL='  ')
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn('900 3600', r.stdout)

    def test_a_non_number_refuses_to_start(self):
        r = self._start(MEDIA_SIGNED_URL_TTL='15m')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('ValueError', r.stderr)

    def test_out_of_range_values_refuse_to_start(self):
        for name in ('MEDIA_SIGNED_URL_TTL', 'MEDIA_VIDEO_SIGNED_URL_TTL'):
            for value in ('0', '-5', '59', '86401', '604800'):
                with self.subTest(name=name, value=value):
                    r = self._start(**{name: value})
                    self.assertNotEqual(r.returncode, 0)
                    self.assertIn(f'{name} must be between 60 and 86400 seconds (got {value})', r.stderr)


class SignedTokenExpiryCapTests(SimpleTestCase):
    """A grant whose expiry lies beyond now + 24 h is refused even with a valid signature."""

    def _token(self, expires_at):
        return signing.dumps({'n': 'courses/a.pdf', 'e': int(expires_at), 'd': 0}, salt=SALT, compress=True)

    def test_file_token_within_the_cap_loads(self):
        self.assertEqual(load_token(self._token(time.time() + 86400 - 5)), ('courses/a.pdf', False))

    def test_file_token_beyond_the_cap_is_refused(self):
        with self.assertRaises(signing.BadSignature):
            load_token(self._token(time.time() + 86400 + 60))

    def test_expired_file_token_is_refused(self):
        with self.assertRaises(signing.BadSignature):
            load_token(self._token(time.time() - 1))

    def test_hls_token_beyond_the_cap_is_refused(self):
        ok = signing.dumps({'l': 1, 'u': 1, 'c': 1, 'd': 'x', 'e': int(time.time()) + 3600},
                           salt=hls.TOKEN_SALT, compress=True)
        self.assertEqual(hls.read_token(ok)['l'], 1)
        far = signing.dumps({'l': 1, 'u': 1, 'c': 1, 'd': 'x', 'e': int(time.time()) + 7 * 86400},
                            salt=hls.TOKEN_SALT, compress=True)
        with self.assertRaises(signing.BadSignature):
            hls.read_token(far)

    @override_settings(MEDIA_USE_X_ACCEL=True)
    def test_view_serves_within_the_cap_and_404s_beyond_it(self):
        ok = Client().get(f'/api/media/f/{self._token(time.time() + 3600)}/')
        self.assertEqual(ok.status_code, 200)
        self.assertTrue(ok['X-Accel-Redirect'].endswith('courses/a.pdf'))
        far = Client().get(f'/api/media/f/{self._token(time.time() + 30 * 86400)}/')
        self.assertEqual(far.status_code, 404)
