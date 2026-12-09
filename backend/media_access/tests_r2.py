"""Cloudflare R2 as a media backend (MEDIA_BACKEND=r2): settings selection, presigned URLs, HLS on R2 and the copy
command. No network: presigning is local to botocore, and every bucket call goes to a fake client or a botocore
Stubber (the fake endpoint below does not exist)."""
import hashlib
import os
import shutil
import tempfile
from io import StringIO
from unittest import mock
from urllib.parse import parse_qs, urlsplit

from botocore.exceptions import ClientError
from botocore.stub import Stubber
from decouple import UndefinedValueError
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.core.files.storage import default_storage, storages
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, override_settings

from courses import hls
from courses.models import Lecture
from courses.tests_hls import MASTER, VARIANT, StreamFixture
from media_access.management.commands import migrate_media_to_bucket as copy_cmd
from media_access.signing import signed_name_url
from media_access.storage import PrivateS3Storage, PublicS3Storage
from media_access.storage_settings import PRESIGN_MAX_TTL, media_storage_settings

ACCOUNT = 'acct0123456789'
ENDPOINT_HOST = f'{ACCOUNT}.r2.cloudflarestorage.com'
R2_ENV = {
    'R2_ACCOUNT_ID': ACCOUNT,
    'R2_PRIVATE_BUCKET': 'private-bkt',
    'R2_ACCESS_KEY_ID': 'AKIDFAKE',
    'R2_SECRET_ACCESS_KEY': 'secret-fake',
}
_MISSING = object()


def fake_config(env):
    """decouple.config over a dict."""
    def config(key, default=_MISSING, cast=None):
        if key in env:
            return cast(env[key]) if cast else env[key]
        if default is _MISSING:
            raise UndefinedValueError(key)
        return default
    return config


def r2_settings(signed_ttl=900, video_ttl=3600, **env):
    values = media_storage_settings('r2', fake_config({**R2_ENV, **env}), signed_ttl=signed_ttl, video_ttl=video_ttl)
    return {'MEDIA_BACKEND': 'r2', 'MEDIA_SIGNED_URL_TTL': signed_ttl, 'MEDIA_VIDEO_SIGNED_URL_TTL': video_ttl,
            **values}


def query(url):
    return {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}


class SettingsSelectionTests(SimpleTestCase):
    def build(self, backend, env=None, **ttl):
        return media_storage_settings(backend, fake_config(env or {}), signed_ttl=ttl.get('signed', 900),
                                      video_ttl=ttl.get('video', 3600))

    def test_local_is_the_default(self):
        self.assertEqual(settings.MEDIA_BACKEND, 'local')
        self.assertEqual(settings.STORAGES['default']['BACKEND'], 'django.core.files.storage.FileSystemStorage')
        with open(os.path.join(settings.BASE_DIR, 'project', 'settings.py'), encoding='utf-8') as fh:
            self.assertIn("config('MEDIA_BACKEND', default='local')", fh.read())
        out = self.build('local', {'R2_PRIVATE_BUCKET': 'ignored'})
        self.assertEqual(set(out), {'STORAGES'})   # nothing R2/S3 is read or set
        self.assertTrue(all(v['BACKEND'].startswith('django.') for v in out['STORAGES'].values()))

    def test_unknown_backend_refused(self):
        with self.assertRaisesMessage(ImproperlyConfigured, 'MEDIA_BACKEND must be one of local, s3, r2'):
            self.build('R2')

    def test_r2_options(self):
        out = self.build('r2', R2_ENV)
        self.assertEqual(out['AWS_S3_ENDPOINT_URL'], f'https://{ENDPOINT_HOST}')
        self.assertEqual(out['AWS_S3_REGION_NAME'], 'auto')
        self.assertEqual(out['AWS_S3_SIGNATURE_VERSION'], 's3v4')
        self.assertEqual(out['AWS_S3_ADDRESSING_STYLE'], 'path')
        cfg = out['AWS_S3_CLIENT_CONFIG']
        self.assertEqual((cfg.signature_version, cfg.s3), ('s3v4', {'addressing_style': 'path'}))
        self.assertEqual(cfg.request_checksum_calculation, 'when_required')
        self.assertIsNone(out['AWS_DEFAULT_ACL'])
        self.assertEqual(out['AWS_STORAGE_BUCKET_NAME'], 'private-bkt')
        self.assertEqual((out['AWS_ACCESS_KEY_ID'], out['AWS_SECRET_ACCESS_KEY']), ('AKIDFAKE', 'secret-fake'))
        self.assertEqual((out['AWS_PUBLIC_BUCKET_NAME'], out['AWS_PUBLIC_CUSTOM_DOMAIN']), ('', ''))
        self.assertEqual(out['AWS_CLOUDFRONT_KEY_ID'], '')
        self.assertEqual(out['AWS_QUERYSTRING_EXPIRE'], 900)
        self.assertFalse(out['AWS_S3_FILE_OVERWRITE'])
        self.assertEqual(out['STORAGES']['default']['BACKEND'], 'media_access.storage.PrivateS3Storage')
        self.assertEqual(out['STORAGES']['public']['BACKEND'], 'media_access.storage.PublicS3Storage')

    def test_r2_endpoint_style_and_public_domain(self):
        out = self.build('r2', {**R2_ENV, 'R2_ENDPOINT_URL': f'https://{ACCOUNT}.eu.r2.cloudflarestorage.com/',
                                'R2_ADDRESSING_STYLE': 'virtual', 'R2_PUBLIC_BUCKET': 'public-bkt',
                                'R2_PUBLIC_DOMAIN': 'https://media.example.com/'})
        self.assertEqual(out['AWS_S3_ENDPOINT_URL'], f'https://{ACCOUNT}.eu.r2.cloudflarestorage.com')
        self.assertEqual(out['AWS_S3_CLIENT_CONFIG'].s3, {'addressing_style': 'virtual'})
        self.assertEqual(out['AWS_PUBLIC_CUSTOM_DOMAIN'], 'media.example.com')

    def test_r2_refusals(self):
        cases = [
            ({}, 'R2_ACCOUNT_ID (or R2_ENDPOINT_URL), R2_PRIVATE_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY'),
            ({**R2_ENV, 'R2_ADDRESSING_STYLE': 'auto'}, 'R2_ADDRESSING_STYLE must be path or virtual'),
            ({**R2_ENV, 'R2_ENDPOINT_URL': 'http://x'}, 'must be an https:// URL'),
            ({**R2_ENV, 'R2_PUBLIC_BUCKET': 'pub'}, 'R2_PUBLIC_BUCKET needs R2_PUBLIC_DOMAIN'),
            ({**R2_ENV, 'R2_PUBLIC_DOMAIN': 'media.example.com'}, 'without R2_PUBLIC_BUCKET'),
            ({**R2_ENV, 'R2_PUBLIC_BUCKET': 'p', 'R2_PUBLIC_DOMAIN': 'media.example.com/x'}, 'without a path'),
        ]
        for env, message in cases:
            with self.subTest(env=env), self.assertRaisesMessage(ImproperlyConfigured, message):
                self.build('r2', env)

    def test_r2_ttls_capped_at_seven_days(self):
        self.build('r2', R2_ENV, video=PRESIGN_MAX_TTL)  # the maximum itself is fine
        for ttl in ({'video': PRESIGN_MAX_TTL + 1}, {'signed': 8 * 86400}, {'signed': 0}):
            with self.subTest(ttl=ttl), self.assertRaisesMessage(ImproperlyConfigured, 'at most 7 days'):
                self.build('r2', R2_ENV, **ttl)

    def test_s3_unchanged(self):
        out = self.build('s3', {'AWS_PRIVATE_BUCKET': 'b'})
        self.assertEqual(out['AWS_S3_REGION_NAME'], 'eu-central-1')
        self.assertNotIn('AWS_S3_ENDPOINT_URL', out)
        self.assertNotIn('AWS_S3_CLIENT_CONFIG', out)
        self.assertIsNone(out['AWS_ACCESS_KEY_ID'])
        with self.assertRaises(UndefinedValueError):
            self.build('s3', {})


class PresignTests(SimpleTestCase):
    def test_private_file_presigned_on_the_r2_endpoint(self):
        with override_settings(**r2_settings()):
            url = signed_name_url('student_docs/ids/a.pdf', PrivateS3Storage(), download=True)
        parts, q = urlsplit(url), query(url)
        self.assertEqual((parts.scheme, parts.netloc), ('https', ENDPOINT_HOST))
        self.assertEqual(parts.path, '/private-bkt/student_docs/ids/a.pdf')   # path-style addressing
        self.assertEqual(q['X-Amz-Algorithm'], 'AWS4-HMAC-SHA256')            # s3v4
        self.assertRegex(q['X-Amz-Credential'], r'^AKIDFAKE/\d{8}/auto/s3/aws4_request$')
        self.assertEqual(q['X-Amz-Expires'], '900')
        self.assertEqual(q['response-content-disposition'], 'attachment; filename="a.pdf"')

    def test_virtual_addressing_and_ttl_cap(self):
        with override_settings(**r2_settings(R2_ADDRESSING_STYLE='virtual')):
            url = signed_name_url('courses/lectures/v.mp4', PrivateS3Storage(), ttl=30 * 86400)
        self.assertEqual(urlsplit(url).netloc, f'private-bkt.{ENDPOINT_HOST}')
        self.assertEqual(query(url)['X-Amz-Expires'], str(PRESIGN_MAX_TTL))

    def test_public_files(self):
        with override_settings(**r2_settings(R2_PUBLIC_BUCKET='public-bkt', R2_PUBLIC_DOMAIN='media.example.com')):
            self.assertEqual(PublicS3Storage().url('courses/thumbnails/t.png'),
                             'https://media.example.com/courses/thumbnails/t.png')   # no signature, custom domain
            self.assertEqual(PublicS3Storage()._get_write_parameters('courses/thumbnails/t.png')['CacheControl'],
                             'public, max-age=86400')
        with override_settings(**r2_settings()):   # no public bucket: private bucket, signed for the 7-day maximum
            url = PublicS3Storage().url('courses/thumbnails/t.png')
        self.assertEqual(urlsplit(url).netloc, ENDPOINT_HOST)
        self.assertEqual(query(url)['X-Amz-Expires'], str(PRESIGN_MAX_TTL))

    def test_upload_parameters(self):
        with override_settings(**r2_settings()):
            storage = PrivateS3Storage()
            expected = {'seg_00000.ts': 'video/mp2t', 'index.m3u8': 'application/vnd.apple.mpegurl',
                        'notes.pdf': 'application/pdf', 'v.mp4': 'video/mp4'}
            for name, content_type in expected.items():
                params = storage._get_write_parameters(f'x/{name}')
                self.assertEqual(params['ContentType'], content_type)
                self.assertEqual(params['CacheControl'], 'private, max-age=3600')
                self.assertNotIn('ACL', params)   # R2 has no object ACLs


class _Recorder:
    """Records PutObject calls made through a real botocore client (paired with a Stubber)."""
    def __init__(self, client):
        self.calls = []
        client.meta.events.register('provide-client-params.s3.PutObject', self._capture)

    def _capture(self, params, **kwargs):
        self.calls.append({k: v for k, v in params.items() if k != 'Body'})


class HlsOnR2Tests(SimpleTestCase):
    def test_variant_segments_are_presigned_r2_urls_and_key_stays_relative(self):
        with override_settings(**r2_settings(video_ttl=3600)):
            text = hls.rewrite_variant(VARIANT, 'courses/hls/7/abc', 480, None, storage=default_storage)
        lines = text.splitlines()
        self.assertIn('#EXT-X-KEY:METHOD=AES-128,URI="key"', lines)   # the key is served by Django, never R2
        segs = [l for l in lines if l and not l.startswith('#')]
        self.assertEqual(len(segs), 2)
        for i, seg in enumerate(segs):
            parts = urlsplit(seg)
            self.assertEqual(parts.netloc, ENDPOINT_HOST)
            self.assertEqual(parts.path, f'/private-bkt/courses/hls/7/abc/480/seg_0000{i}.ts')
            self.assertEqual(query(seg)['X-Amz-Expires'], '3600')

    def test_transcode_output_uploads_to_the_selected_storage_without_the_key(self):
        def fake_ffmpeg(cmd, **kwargs):   # what ffmpeg writes: playlists + encrypted segments, never the key
            out_dir = os.path.dirname(os.path.dirname(cmd[-1]))
            os.makedirs(os.path.join(out_dir, '360'))
            with open(os.path.join(out_dir, 'master.m3u8'), 'w') as fh:
                fh.write(MASTER)
            with open(os.path.join(out_dir, '360', 'index.m3u8'), 'w') as fh:
                fh.write(VARIANT)
            with open(os.path.join(out_dir, '360', 'seg_00000.ts'), 'wb') as fh:
                fh.write(b'\x47' * 188)
            keyinfo = cmd[cmd.index('-hls_key_info_file') + 1]
            self.assertTrue(os.path.exists(open(keyinfo).read().split('\n')[1]))   # key exists only meanwhile

        probe = {'streams': [{'codec_type': 'video', 'height': 360}]}
        with mock.patch('courses.hls.subprocess.run', side_effect=fake_ffmpeg):
            work, out_dir, key_hex, heights = hls.transcode('in.mp4', probe)
        try:
            self.assertEqual((len(key_hex), heights), (32, [360]))
            self.assertFalse(os.path.exists(os.path.join(work, 'enc.key')))
            with override_settings(**r2_settings()):
                client = storages['default'].connection.meta.client
                rec = _Recorder(client)
                with Stubber(client) as stub:
                    for _ in range(3):   # per file: HEAD (name free?) then PUT
                        stub.add_client_error('head_object', http_status_code=404)
                        stub.add_response('put_object', {'ETag': '"x"'})
                    hls.upload_dir(out_dir, 'courses/hls/7/abc')   # default storage = the selected one
                    stub.assert_no_pending_responses()
                self.assertIsInstance(storages['default'], PrivateS3Storage)
        finally:
            hls.cleanup(work)
        got = {c['Key']: c['ContentType'] for c in rec.calls}
        self.assertEqual(got, {'courses/hls/7/abc/master.m3u8': 'application/vnd.apple.mpegurl',
                               'courses/hls/7/abc/360/index.m3u8': 'application/vnd.apple.mpegurl',
                               'courses/hls/7/abc/360/seg_00000.ts': 'video/mp2t'})
        self.assertTrue(all(c['Bucket'] == 'private-bkt' and 'ACL' not in c for c in rec.calls))


class HlsViewsOnR2Tests(StreamFixture):
    """The views on R2: playlists are read from the bucket by Django (patched here), segments presigned, and the
    paused gate (PR 174) still refuses master and key; the AES key is still answered by Django."""

    def setUp(self):
        super().setUp()
        self.hls_dir = Lecture.objects.get(pk=self.lecture.pk).hls_dir
        texts = {f'{self.hls_dir}/master.m3u8': MASTER, f'{self.hls_dir}/480/index.m3u8': VARIANT}
        patcher = mock.patch('courses.hls.read_text', side_effect=lambda name, storage=None: texts[name])
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_segments_presigned_and_pause_gate_holds(self):
        base = self._path(self._video()['video']['hls']).rsplit('/', 1)[0]
        self.client.force_authenticate(user=None)
        with override_settings(**r2_settings()):
            self.assertEqual(self.client.get(f'{base}/master.m3u8').status_code, 200)
            variant = self.client.get(f'{base}/480.m3u8').content.decode()
            segs = [l for l in variant.splitlines() if l and not l.startswith('#')]
            self.assertTrue(segs and all(urlsplit(s).netloc == ENDPOINT_HOST for s in segs), variant)
            self.assertIn('URI="key"', variant)
            key = self.client.get(f'{base}/key')
            self.assertEqual(key.content, bytes.fromhex('00112233445566778899aabbccddeeff'))
            with mock.patch('core.suspension.is_suspended', return_value=True):
                self.assertEqual(self.client.get(f'{base}/master.m3u8').status_code, 404)
                self.assertEqual(self.client.get(f'{base}/key').status_code, 404)


# ── The copy command ────────────────────────────────────────────────────────
class FakeS3Client:
    """An in-memory bucket: head_object / put_object / upload_file as boto3 answers them."""
    def __init__(self):
        self.objects = {}     # (bucket, key) -> (bytes, params)
        self.puts = []
        self.fail_next_put = False

    def head_object(self, Bucket, Key):
        if (Bucket, Key) not in self.objects:
            raise ClientError({'Error': {'Code': '404'}, 'ResponseMetadata': {'HTTPStatusCode': 404}}, 'HeadObject')
        data = self.objects[(Bucket, Key)][0]
        return {'ContentLength': len(data), 'ETag': f'"{hashlib.md5(data).hexdigest()}"'}

    def put_object(self, Bucket, Key, Body, **params):
        if self.fail_next_put:
            self.fail_next_put = False
            raise ClientError({'Error': {'Code': 'InternalError'}, 'ResponseMetadata': {'HTTPStatusCode': 500}},
                              'PutObject')
        self.puts.append(Key)
        self.objects[(Bucket, Key)] = (Body.read(), params)


class CopyCommandTests(SimpleTestCase):
    FILES = {
        'courses/thumbnails/t.png': b'png-bytes',
        'student_docs/ids/a.pdf': b'%PDF-1.4 fake',
        'courses/hls/7/abc/480/seg_00000.ts': b'\x47' * 376,
        'courses/hls/7/abc/480/index.m3u8': VARIANT.encode(),
    }

    def setUp(self):
        self.src = tempfile.mkdtemp(prefix='media-src-')
        self.addCleanup(shutil.rmtree, self.src, True)
        for key, data in self.FILES.items():
            os.makedirs(os.path.join(self.src, os.path.dirname(key)), exist_ok=True)
            with open(os.path.join(self.src, key), 'wb') as fh:
                fh.write(data)
        self.fake = FakeS3Client()
        conn = mock.Mock()
        conn.meta.client = self.fake
        for cls in (PrivateS3Storage, PublicS3Storage):
            p = mock.patch.object(cls, 'connection', new_callable=mock.PropertyMock, return_value=conn)
            p.start()
            self.addCleanup(p.stop)
        self.r2 = override_settings(**r2_settings(R2_PUBLIC_BUCKET='public-bkt', R2_PUBLIC_DOMAIN='media.example.com'))
        self.r2.enable()
        self.addCleanup(self.r2.disable)

    def run_cmd(self, *args):
        out, err = StringIO(), StringIO()
        call_command('migrate_media_to_bucket', '--source', self.src, *args, stdout=out, stderr=err)
        return out.getvalue()

    def local_snapshot(self):
        return {k: open(os.path.join(self.src, k), 'rb').read() for k in self.FILES}

    def test_copies_verifies_and_is_idempotent(self):
        out = self.run_cmd()
        self.assertIn('copied=4 ok=0', out)
        self.assertEqual(set(self.fake.objects), {
            ('public-bkt', 'courses/thumbnails/t.png'), ('private-bkt', 'student_docs/ids/a.pdf'),
            ('private-bkt', 'courses/hls/7/abc/480/seg_00000.ts'), ('private-bkt', 'courses/hls/7/abc/480/index.m3u8')})
        params = self.fake.objects[('private-bkt', 'courses/hls/7/abc/480/seg_00000.ts')][1]
        self.assertEqual((params['ContentType'], params['CacheControl']), ('video/mp2t', 'private, max-age=3600'))
        self.assertEqual(self.fake.objects[('public-bkt', 'courses/thumbnails/t.png')][1]['CacheControl'],
                         'public, max-age=86400')
        self.assertEqual(self.local_snapshot(), self.FILES)   # local files untouched

        self.fake.puts.clear()
        self.assertIn('copied=0 ok=4', self.run_cmd())          # second run: nothing to do
        self.assertEqual(self.fake.puts, [])
        self.assertIn('ok=4 missing=0 differs=0', self.run_cmd('--verify-only'))

    def test_changed_object_is_replaced_and_prefix_limits(self):
        self.run_cmd()
        bkt_key = ('private-bkt', 'student_docs/ids/a.pdf')
        self.fake.objects[bkt_key] = (b'%PDF-1.4 fakf', {})   # same size, other bytes: ETag differs
        with self.assertRaisesMessage(CommandError, 'does not hold every local file'):
            self.run_cmd('--verify-only')
        self.assertIn('copied=0 ok=0 missing=0 differs=1', self.run_cmd('--dry-run', '--prefix', 'student_docs/'))
        self.fake.puts.clear()
        self.assertIn('copied=1 ok=3', self.run_cmd())
        self.assertEqual(self.fake.puts, ['student_docs/ids/a.pdf'])
        self.assertEqual(self.fake.objects[bkt_key][0], self.FILES['student_docs/ids/a.pdf'])

    def test_dry_run_writes_nothing_and_a_failure_resumes(self):
        self.assertIn('missing=4', self.run_cmd('--dry-run'))
        self.assertEqual(self.fake.objects, {})
        self.fake.fail_next_put = True
        with self.assertRaisesMessage(CommandError, 'Some files failed'):
            self.run_cmd()
        self.assertEqual(len(self.fake.objects), 3)
        self.assertIn('copied=1 ok=3', self.run_cmd())   # the rerun copies only what is missing

    def test_refuses_without_a_bucket_backend(self):
        self.r2.disable()
        try:
            with self.assertRaisesMessage(CommandError, 'Set MEDIA_BACKEND=s3 or r2'):
                self.run_cmd()
            out = self.run_cmd('--dry-run')   # local backend: lists the split only
            self.assertIn('[dry-run] public  courses/thumbnails/t.png', out)
            self.assertIn('[dry-run] private student_docs/ids/a.pdf', out)
        finally:
            self.r2.enable()

    def test_etag_of_multipart_objects(self):
        path = os.path.join(self.src, 'big.bin')
        with open(path, 'wb') as fh:
            fh.write(b'a' * (copy_cmd.MB * 8) + b'b' * 10)
        parts = [hashlib.md5(b'a' * (copy_cmd.MB * 8)).digest(), hashlib.md5(b'b' * 10).digest()]
        self.assertTrue(copy_cmd.etag_matches(path, f'"{hashlib.md5(b"".join(parts)).hexdigest()}-2"'))
        self.assertFalse(copy_cmd.etag_matches(path, '"0123-2"'))


class CopyCommandBotocoreTests(SimpleTestCase):
    """The real Bucket adapter against a botocore Stubber: HEAD/PUT parameters are valid for the S3 API model."""

    def test_head_and_put(self):
        src = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, src, True)
        path = os.path.join(src, 'a.pdf')
        with open(path, 'wb') as fh:
            fh.write(b'%PDF')
        md5 = hashlib.md5(b'%PDF').hexdigest()
        with override_settings(**r2_settings()):
            bucket = copy_cmd.Bucket(PrivateS3Storage())
            with Stubber(bucket.client) as stub:
                stub.add_client_error('head_object', http_status_code=404,
                                      expected_params={'Bucket': 'private-bkt', 'Key': 'docs/a.pdf'})
                stub.add_response('put_object', {'ETag': f'"{md5}"'}, expected_params={
                    'Bucket': 'private-bkt', 'Key': 'docs/a.pdf', 'Body': mock.ANY,
                    'ContentType': 'application/pdf', 'CacheControl': 'private, max-age=3600'})
                stub.add_response('head_object', {'ContentLength': 4, 'ETag': f'"{md5}"'})
                self.assertIsNone(bucket.head('docs/a.pdf'))
                bucket.put('docs/a.pdf', path, 4)
                size, etag = bucket.head('docs/a.pdf')
                stub.assert_no_pending_responses()
        self.assertEqual(size, 4)
        self.assertTrue(copy_cmd.etag_matches(path, etag))
