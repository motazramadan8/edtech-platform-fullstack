"""Service paused mode, P2-1 (design: P2 "service paused" §1, §3.1, §4): core.suspension.is_suspended(), the
support link, GET /api/status/ and the staff features-state fields. The gate (P2-2): core/tests_suspension_gate.py."""
import io
import os
from unittest import mock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from django.core.management import call_command
from django.test import SimpleTestCase, override_settings

from core import feature_entitlements as fe
from core import feature_file, suspension
from core.testing import BaseAPITest, Factory
from core.tests_features import NOW, SLUG, _FeaturesBase

DAY = 86400
GRACE = fe.GRACE_SECONDS
STATUS_URL = '/api/status/'
STATE_URL = '/api/dashboard/features-state/'
# Made-up codes that match the allow-list; never a real group.
LINK = 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12'
LINK_20 = 'https://chat.whatsapp.com/' + 'A' * 20
LINK_24 = 'https://chat.whatsapp.com/' + 'b' * 24


class SupportLinkRuleTests(SimpleTestCase):
    """The same accept and refuse cases as the control plane's tests/fleet/test_support_link.py."""

    def test_accepts(self):
        for link in (LINK, LINK_20, LINK_24):
            with self.subTest(link):
                self.assertEqual(suspension.valid_support_link(link), link)

    def test_refuses(self):
        refused = [
            None, '', 42, ['x'],
            'http://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12',               # bad scheme
            'HTTPS://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12',
            'javascript:alert(1)//chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12',
            'https://evil.example/AbCdEfGhIjKlMnOpQrSt12',                     # another host
            'https://chat.whatsapp.com.evil.example/AbCdEfGhIjKlMnOpQrSt12',
            'https://wa.me/AbCdEfGhIjKlMnOpQrSt12',
            'https://user@chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12',          # user
            'https://chat.whatsapp.com:443/AbCdEfGhIjKlMnOpQrSt12',           # port
            'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12?x=1',           # query
            'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12#x',             # fragment
            'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12/',              # path
            'https://chat.whatsapp.com/' + 'A' * 19,                           # too short
            'https://chat.whatsapp.com/' + 'A' * 25,                           # too long
            'https://chat.whatsapp.com/AbCdEfGhIj-lMnOpQrSt12',                # not a letter or digit
            LINK + '\n',
            ' ' + LINK,
        ]
        for link in refused:
            with self.subTest(link):
                self.assertIsNone(suspension.valid_support_link(link))

    def test_max_length_holds(self):
        self.assertLessEqual(len(LINK_24), suspension.SUPPORT_WHATSAPP_MAX)
        self.assertIs(suspension.SUPPORT_WHATSAPP, feature_file.SUPPORT_WHATSAPP)


class PayloadLinkTests(SimpleTestCase):
    """The optional payload field: read after the signature; absent or invalid is None and never fails the file."""

    def setUp(self):
        self.key = Ed25519PrivateKey.generate()

    def verify(self, **kw):
        raw = feature_file.sign(self.key, client=SLUG, version=1, issued_at=NOW - 60, expires_at=NOW + 3600,
                                enabled=['lecture_chapters'], **kw)
        return feature_file.verify(raw, self.key.public_key(), client=SLUG, now=NOW)

    def test_absent_is_none_and_the_payload_is_the_five_field_form(self):
        self.assertIsNone(self.verify().support_whatsapp_url)
        raw = feature_file.sign(self.key, client=SLUG, version=1, issued_at=1, expires_at=2, enabled=[])
        data = feature_file.read_signed_payload(raw, self.key.public_key())
        self.assertEqual(set(data), {'client', 'version', 'issued_at', 'expires_at', 'enabled'})

    def test_good_link(self):
        p = self.verify(support_whatsapp_url=LINK)
        self.assertEqual((p.support_whatsapp_url, p.enabled), (LINK, ('lecture_chapters',)))

    def test_bad_link_is_none_and_the_file_stays_valid(self):
        for bad in ('http://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12', 'https://evil.example/AbCdEfGhIjKlMnOpQrSt12',
                    LINK + '?q=1', 'https://chat.whatsapp.com/' + 'A' * 60, 7, ['x'], {'u': LINK}, True):
            with self.subTest(bad):
                p = self.verify(support_whatsapp_url=bad)
                self.assertIsNone(p.support_whatsapp_url)
                self.assertEqual((p.version, p.enabled), (1, ('lecture_chapters',)))


class _SuspensionBase(_FeaturesBase):
    def marker(self):
        return self.path.with_name('suspended')

    def assertSuspended(self, expected):
        self.tick()   # past the 2 s cache
        self.assertIs(suspension.is_suspended(), expected)
        self.assertIs(fe.health_block()['suspended'], expected)   # health_block uses is_suspended()


class IsSuspendedTests(_SuspensionBase):
    def test_neither(self):
        self.write(self.signed(version=1))
        self.assertSuspended(False)

    def test_marker_only_file_folder_or_dangling_symlink(self):
        self.assertSuspended(False)
        self.marker().write_text('7\n')
        self.assertSuspended(True)
        self.marker().unlink()
        self.assertSuspended(False)
        self.marker().mkdir()
        self.assertSuspended(True)
        self.marker().rmdir()
        os.symlink(self.path.with_name('nowhere'), self.marker())
        self.assertSuspended(True)

    def test_file_only(self):
        self.write(self.signed(version=4, enabled=['lecture_chapters', 'suspended_mode']))
        self.assertSuspended(True)

    def test_both(self):
        self.marker().write_text('4\n')
        self.write(self.signed(version=4, enabled=['suspended_mode']))
        self.assertSuspended(True)

    def test_grace_period(self):
        self.write(self.signed(version=5, enabled=['suspended_mode'], expires_at=NOW + 10))
        self.assertSuspended(True)
        self.now = NOW + 20                       # expired, in its grace
        self.assertSuspended(True)
        self.assertEqual(fe.file_state()['state'], 'grace')
        self.now = NOW + 10 + GRACE               # past the grace: the verdict is empty
        self.assertSuspended(False)
        self.marker().write_text('5\n')           # ...but the marker still says paused
        self.assertSuspended(True)

    def test_invalid_file_plus_marker(self):
        self.write(self.signed(version=9, key=Ed25519PrivateKey.generate(), enabled=['suspended_mode']))
        self.assertSuspended(False)
        self.marker().write_text('9\n')
        self.assertSuspended(True)

    def test_higher_file_without_suspended_mode_lifts_it_once_the_marker_is_gone(self):
        self.marker().write_text('4\n')
        self.write(self.signed(version=4, enabled=['suspended_mode']))
        self.assertSuspended(True)
        self.write(self.signed(version=5, enabled=['lecture_chapters']))
        self.assertSuspended(True)                # the installer removes the marker only after the file
        self.marker().unlink()
        self.assertSuspended(False)
        self.write(self.signed(version=4, enabled=['suspended_mode']))   # an older suspended file is a rollback
        self.assertSuspended(False)

    def test_marker_alone_is_not_a_feature(self):
        # A marker alone: suspended, while suspended_mode is not an enabled feature.
        self.write(self.signed(version=1))
        self.marker().write_text('1\n')
        self.assertSuspended(True)
        self.assertNotIn('suspended_mode', fe.enabled_features())

    def test_not_configured(self):
        self.configure(path='')
        self.assertSuspended(False)

    def test_cached_for_two_seconds(self):
        self.assertSuspended(False)
        self.marker().write_text('1\n')
        with mock.patch.object(os.path, 'lexists', wraps=os.path.lexists) as lexists:
            self.assertIs(suspension.is_suspended(), False)   # cached
            self.mono += fe.CACHE_SECONDS - 0.1
            self.assertIs(suspension.is_suspended(), False)
            self.assertEqual(lexists.call_count, 0)
            self.mono += 0.1
            self.assertIs(suspension.is_suspended(), True)
            self.assertEqual(lexists.call_count, 1)
            self.assertIs(suspension.is_suspended(), True)
            self.assertEqual(lexists.call_count, 1)

    def test_reset_cache_forgets_the_answer(self):
        self.assertSuspended(False)
        self.marker().write_text('1\n')
        fe.reset_cache()
        self.assertIs(suspension.is_suspended(), True)

    def test_the_marker_wins_over_a_raising_verdict(self):
        """The marker is checked first and on its own: an exception in the verdict path never hides it."""
        self.marker().write_text('1\n')
        with mock.patch.object(fe, 'accepted_verdict', side_effect=RuntimeError('x')):
            self.assertIs(suspension.is_suspended(), True)

    def test_a_raising_marker_check_still_reads_the_verdict(self):
        self.write(self.signed(version=1, enabled=['suspended_mode']))
        with mock.patch.object(fe, 'suspended_marker_present', side_effect=RuntimeError('x')):
            self.assertIs(suspension.is_suspended(), True)

    def test_unexpected_error_never_raises(self):
        boom = mock.patch.object(fe, 'suspended_marker_present', side_effect=RuntimeError('x'))
        with boom, self.assertLogs('features', level='ERROR') as logs:
            self.assertIs(suspension.is_suspended(), False)   # no last answer: False, with an ERROR line
        self.assertIn('answering not paused', '\n'.join(logs.output))
        self.marker().write_text('1\n')
        self.assertSuspended(True)
        self.tick()
        with boom, self.assertLogs('features', level='ERROR') as logs:
            self.assertIs(suspension.is_suspended(), True)    # the last known answer
        self.assertIn('keeping the last answer', '\n'.join(logs.output))


class SupportLinkSourceTests(_SuspensionBase):
    def test_absent(self):
        self.write(self.signed(version=1, enabled=['suspended_mode']))
        self.assertIsNone(suspension.support_link())

    def test_from_the_accepted_file(self):
        self.write(self.signed_link(version=1))
        self.assertEqual(suspension.support_link(), LINK)

    def test_invalid_link_in_a_valid_file(self):
        self.write(self.signed_link(version=1, link='https://evil.example/AbCdEfGhIjKlMnOpQrSt12'))
        self.assertIsNone(suspension.support_link())
        self.assertIsNotNone(fe.accepted_verdict())   # the file itself is accepted

    def test_fallback_reads_an_expired_genuine_file(self):
        self.write(self.signed_link(version=3, issued_at=NOW - 30 * DAY, expires_at=NOW - 20 * DAY))
        self.marker().write_text('3\n')
        self.assertIsNone(fe.accepted_verdict())   # never accepted: no verdict
        self.assertEqual(suspension.support_link(), LINK)
        self.assertSuspended(True)

    def test_fallback_refuses_another_key_or_client(self):
        self.write(self.signed_link(version=3, key=Ed25519PrivateKey.generate()))
        self.assertIsNone(suspension.support_link())
        self.write(self.signed_link(version=3, client='someone-else'))
        self.tick()
        self.assertIsNone(suspension.support_link())

    def test_no_file(self):
        self.assertIsNone(suspension.support_link())
        self.configure(path='')
        self.assertIsNone(suspension.support_link())

    def test_never_logged(self):
        with self.assertLogs('features', level='DEBUG') as logs:
            self.write(self.signed_link(version=1, enabled=['suspended_mode']))
            fe.enabled_features()
            suspension.support_link()
            self.tick()
            fe.health_block(include_envelope=False)
            fe.reset_cache()
            self.write(self.signed_link(version=2, key=Ed25519PrivateKey.generate()))
            fe.enabled_features()
            suspension.support_link()
        self.assertNotIn('chat.whatsapp', '\n'.join(logs.output))

    def signed_link(self, *, version, enabled=('lecture_chapters',), link=LINK, client=SLUG, key=None,
                    issued_at=NOW - 60, expires_at=NOW + 3600):
        return feature_file.sign(key or self.key, client=client, version=version, issued_at=issued_at,
                                 expires_at=expires_at, enabled=list(enabled), support_whatsapp_url=link)


class _EndpointBase(_SuspensionBase, BaseAPITest):
    def setUp(self):
        _FeaturesBase.setUp(self)
        BaseAPITest.setUp(self)

    def signed_link(self, **kw):
        return SupportLinkSourceTests.signed_link(self, **kw)


class ServiceStatusTests(_EndpointBase):
    def test_anonymous_and_only_the_one_key(self):
        r = self.client.get(STATUS_URL)
        self.assertEqual((r.status_code, r.json()), (200, {'suspended': False}))
        self.assertEqual(r['Cache-Control'], 'no-store')
        self.write(self.signed_link(version=1, enabled=['suspended_mode']))
        self.tick()
        r = self.client.get(STATUS_URL)
        self.assertEqual(r.json(), {'suspended': True})
        self.assertNotIn(b'whatsapp', r.content)

    def test_marker_only(self):
        self.marker().write_text('1\n')
        self.assertEqual(self.client.get(STATUS_URL).json(), {'suspended': True})

    def test_a_stale_token_is_not_a_401(self):
        self.client.credentials(HTTP_AUTHORIZATION='Bearer not-a-token')
        r = self.client.get(STATUS_URL)
        self.assertEqual((r.status_code, r.json()), (200, {'suspended': False}))

    def test_read_only(self):
        self.assertEqual(self.client.post(STATUS_URL, {}).status_code, 405)

    def test_the_link_is_in_no_public_endpoint(self):
        self.write(self.signed_link(version=1, enabled=['suspended_mode', 'lecture_chapters']))
        self.marker().write_text('1\n')
        self.tick()
        for url in (STATUS_URL, '/api/client-config/', '/api/features/', '/api/health/'):
            with self.subTest(url):
                r = self.client.get(url)
                self.assertEqual(r.status_code, 200)
                self.assertNotIn(b'whatsapp', r.content)


class FeaturesStateSuspensionTests(_EndpointBase):
    def setUp(self):
        super().setUp()
        self.staff = Factory.staff(superuser=True)

    def test_staff_only(self):
        self.assertIn(self.client.get(STATE_URL).status_code, (401, 403))
        self.auth(Factory.school_student())
        self.assertEqual(self.client.get(STATE_URL).status_code, 403)
        self.auth(Factory.staff())   # staff without a role
        self.assertEqual(self.client.get(STATE_URL).status_code, 403)

    def jwt(self, user):
        # The read-only gate (P2-2) reads the JWT itself while paused; force_authenticate never reaches it.
        from rest_framework_simplejwt.tokens import AccessToken
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {AccessToken.for_user(user)}')

    def test_both_fields(self):
        self.jwt(self.staff)
        self.assertEqual(self.client.get(STATE_URL).json(),
                         {'state': 'none', 'days_left': None, 'suspended': False, 'support_whatsapp_url': None})
        self.write(self.signed_link(version=1, enabled=['suspended_mode'], expires_at=NOW + 30 * DAY))
        self.tick()
        r = self.client.get(STATE_URL)
        self.assertEqual(r.json(), {'state': 'valid', 'days_left': 30, 'suspended': True,
                                    'support_whatsapp_url': LINK})
        self.assertIn('no-store', r['Cache-Control'])

    def test_marker_and_no_link(self):
        self.jwt(self.staff)
        self.write(self.signed(version=1))
        self.marker().write_text('1\n')
        body = self.client.get(STATE_URL).json()
        self.assertEqual((body['suspended'], body['support_whatsapp_url']), (True, None))

    def test_bad_link_is_null(self):
        self.auth(self.staff)
        self.write(self.signed_link(version=1, link='http://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrSt12'))
        self.assertIsNone(self.client.get(STATE_URL).json()['support_whatsapp_url'])


class FeaturesStatusLinkTests(_FeaturesBase):
    def status(self):
        out = io.StringIO()
        with mock.patch('core.management.commands.features_status.time.time', return_value=NOW):
            try:
                call_command('features_status', stdout=out)
            except SystemExit:
                pass
        return out.getvalue()

    def test_present_or_absent_never_the_value(self):
        self.write(self.signed(version=1))
        self.assertIn('support link: absent', self.status())
        self.write(feature_file.sign(self.key, client=SLUG, version=2, issued_at=NOW - 60, expires_at=NOW + 3600,
                                     enabled=[], support_whatsapp_url=LINK))
        text = self.status()
        self.assertIn('support link: present', text)
        self.assertNotIn('whatsapp', text)


@override_settings(FEATURES_FILE_PATH='')
class NotConfiguredTests(SimpleTestCase):
    def test_false_without_a_flags_file_path(self):
        fe.reset_cache()
        self.addCleanup(fe.reset_cache)
        self.assertIs(suspension.is_suspended(), False)
        self.assertIsNone(suspension.support_link())
