"""P-ROT-a: the signed key-rotation file (core/feature_file.py), the runtime's trusted key (core/feature_trust.py),
the installer's in-image rotation verifier (core/feature_rotation_verify.py), the signing script's --rotation, and
the shared rotation test vector of the control plane (control-plane PR #59, backend/tests/features/rotation_vector/).

Every key here is generated in the test. The vector's two keys are derived from the control plane's documented test
seeds (sha256 of a public string), exactly as its own test does; no private key is committed anywhere."""
import contextlib
import hashlib
import io
import json
import logging
import os
import stat
import time
from pathlib import Path
from unittest import mock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from django.conf import settings
from django.core.management import call_command
from django.test import SimpleTestCase, override_settings

from core import feature_deploy
from core import feature_entitlements as fe
from core import feature_file
from core import feature_rotation_verify as frv
from core import feature_trust
from core.feature_file import FeatureFileError
from core.tests_features import NOW, SLUG, _FeaturesBase
from core.tests_features_delivery import _TmpDir, a_client, signer

DAY = 86400
VECTOR = Path(__file__).resolve().parent / 'test_vectors' / 'features_rotation'


def text(key) -> str:
    return feature_file.public_key_text(key.public_key() if hasattr(key, 'public_key') else key)


def rotation(old, new, *, client=SLUG, issued_at=NOW - 60, lifetime=7 * DAY, not_before=None):
    return feature_file.sign_rotation(old, client=client, new_public_key=new.public_key(), issued_at=issued_at,
                                      expires_at=issued_at + lifetime, not_before=not_before)


def envelope(fmt: str, payload: bytes, signature: bytes) -> bytes:
    body = {'format': fmt, 'payload': feature_file.b64url_encode(payload),
            'signature': feature_file.b64url_encode(signature)}
    return (json.dumps(body, indent=2) + '\n').encode()


def payload_of(raw: bytes) -> bytes:
    return feature_file.b64url_decode(json.loads(raw)['payload'])


def crafted(private, base: bytes, **changes) -> bytes:
    """A rotation signed by `private` whose payload is `base`'s with fields changed (checks after the signature)."""
    data = json.loads(payload_of(base)) | changes
    payload = json.dumps(data, separators=(',', ':'), sort_keys=True).encode()
    return envelope(feature_file.ROTATION_FORMAT, payload, private.sign(feature_file.ROTATION_PREFIX + payload))


# ── the format and verify_rotation ────────────────────────────────────────────────────────────────────────────────

class VerifyRotationTests(SimpleTestCase):
    def setUp(self):
        self.old = Ed25519PrivateKey.generate()
        self.new = Ed25519PrivateKey.generate()
        self.good = rotation(self.old, self.new)

    def verify(self, raw, *, key=None, client=SLUG, now=NOW, last=None):
        return feature_file.verify_rotation(raw, (key or self.old).public_key(), client=client, now=now,
                                            last_issued_at=last)

    def assertRefused(self, raw, reason, **kw):
        with self.assertRaises(FeatureFileError) as cm:
            self.verify(raw, **kw)
        self.assertEqual(cm.exception.reason, reason, cm.exception)

    def test_accepts_a_good_file(self):
        r = self.verify(self.good)
        self.assertEqual(r.client, SLUG)
        self.assertEqual(r.old_fingerprint, feature_file.fingerprint(self.old.public_key()))
        self.assertEqual(r.new_fingerprint, feature_file.fingerprint(self.new.public_key()))
        self.assertEqual(r.new_public_key_text, text(self.new))
        self.assertEqual((r.issued_at, r.not_before, r.expires_at), (NOW - 60, NOW - 60, NOW - 60 + 7 * DAY))

    def test_the_format_and_the_canonical_payload(self):
        env = json.loads(self.good)
        self.assertEqual(list(env), ['format', 'payload', 'signature'])
        self.assertEqual(env['format'], 'edtech-features-rotation/1')
        payload = payload_of(self.good)
        data = json.loads(payload)
        self.assertEqual(payload, json.dumps(data, separators=(',', ':'), sort_keys=True).encode())
        self.assertEqual(payload, feature_file.rotation_payload_bytes(**data))
        self.assertEqual(sorted(data), ['client', 'expires_at', 'issued_at', 'new_fingerprint', 'new_public_key',
                                        'not_before', 'old_fingerprint'])
        self.assertEqual(len(data['new_public_key']), 43)
        self.assertNotIn('=', data['new_public_key'])
        self.assertEqual(feature_file.rotation_signed_bytes(payload), b'edtech-features-rotation/1\n' + payload)
        self.old.public_key().verify(feature_file.b64url_decode(env['signature']),
                                     feature_file.rotation_signed_bytes(payload))

    def test_extra_payload_fields_are_ignored(self):
        self.verify(crafted(self.old, self.good, comment='anything'))

    def test_exactly_seven_days_is_accepted_and_one_second_more_is_not(self):
        self.verify(rotation(self.old, self.new, lifetime=7 * DAY))
        self.assertRefused(rotation(self.old, self.new, lifetime=7 * DAY + 1), 'lifetime_too_long')

    def test_one_byte_changed_in_the_payload_or_the_signature(self):
        env = json.loads(self.good)
        for field in ('payload', 'signature'):
            with self.subTest(field):
                value = env[field]
                flipped = value[:10] + ('A' if value[10] != 'A' else 'B') + value[11:]
                self.assertRefused(json.dumps({**env, field: flipped}).encode(), 'bad_signature')

    def test_another_key(self):
        self.assertRefused(self.good, 'bad_signature', key=Ed25519PrivateKey.generate())

    def test_a_later_file_signed_by_the_old_key_is_refused_once_the_new_key_is_trusted(self):
        """S-V7: after A→B the server trusts B; a rotation A→C signed by A no longer verifies."""
        later = rotation(self.old, Ed25519PrivateKey.generate(), issued_at=NOW)
        self.assertRefused(later, 'bad_signature', key=self.new)

    def test_another_client(self):
        self.assertRefused(rotation(self.old, self.new, client='another-client'), 'wrong_client')

    def test_stale_old_fingerprint(self):
        other = Ed25519PrivateKey.generate()
        self.assertRefused(crafted(self.old, self.good, old_fingerprint=feature_file.fingerprint(other.public_key())),
                           'stale_rotation')

    def test_new_fingerprint_not_of_the_new_key(self):
        other = Ed25519PrivateKey.generate()
        self.assertRefused(crafted(self.old, self.good, new_fingerprint=feature_file.fingerprint(other.public_key())),
                           'bad_new_key')

    def test_bad_new_key_text(self):
        for bad in (text(self.new) + '=', feature_file.b64url_encode(b'x' * 31), text(self.new)[:-1] + '+',
                    'A' * 44, ''):
            with self.subTest(bad):
                reason = 'bad_payload' if bad == '' else 'bad_new_key'
                self.assertRefused(crafted(self.old, self.good, new_public_key=bad), reason)

    def test_the_same_key(self):
        same = rotation(self.old, self.old)
        self.assertRefused(same, 'same_key')

    def test_bad_types(self):
        for changes in ({'issued_at': True}, {'expires_at': -1}, {'not_before': 'x'}, {'issued_at': 2 ** 63},
                        {'client': ''}, {'client': 5}, {'old_fingerprint': None}, {'expires_at': 1.5}):
            with self.subTest(changes):
                self.assertRefused(crafted(self.old, self.good, **changes), 'bad_payload')

    def test_times_out_of_order(self):
        issued = NOW - 60
        for changes in ({'not_before': issued - 1}, {'not_before': issued + 7 * DAY},
                        {'expires_at': issued, 'not_before': issued}):
            with self.subTest(changes):
                self.assertRefused(crafted(self.old, self.good, **changes), 'bad_payload')

    def test_window(self):
        issued = NOW
        raw = rotation(self.old, self.new, issued_at=issued)
        self.verify(raw, now=issued - 300)                       # clock skew allowed
        self.assertRefused(raw, 'not_yet_valid', now=issued - 301)
        later = rotation(self.old, self.new, issued_at=issued, not_before=issued + 3600)
        self.verify(later, now=issued + 3600 - 300)
        self.assertRefused(later, 'not_yet_valid', now=issued + 3600 - 301)
        self.verify(raw, now=issued + 7 * DAY - 1)
        self.assertRefused(raw, 'expired', now=issued + 7 * DAY)

    def test_anti_replay_state(self):
        self.verify(self.good, last=NOW - 61)
        self.assertRefused(self.good, 'rotation_rollback', last=NOW - 60)
        self.assertRefused(self.good, 'rotation_rollback', last=NOW)

    def test_malformed(self):
        cases = [
            (b' ' * (feature_file.MAX_FILE_BYTES + 1), 'too_large'),
            (b'not json', 'bad_json'),
            (b'\xff\xfe', 'bad_json'),
            (b'[]', 'bad_format'),
            (b'{"format": "edtech-features-rotation/1"}', 'unsigned'),
            (b'{"format": "edtech-features-rotation/1", "payload": "a+b", "signature": "x"}', 'bad_encoding'),
        ]
        for raw, reason in cases:
            with self.subTest(reason):
                self.assertRefused(raw, reason)

    def test_duplicate_keys_are_refused(self):
        env = json.loads(self.good)
        dup_envelope = ('{"format": "edtech-features-rotation/1", "format": "edtech-features-rotation/1", '
                        f'"payload": "{env["payload"]}", "signature": "{env["signature"]}"}}').encode()
        self.assertRefused(dup_envelope, 'bad_json')
        payload = payload_of(self.good)
        dup = payload[:-1] + b',"client":"' + SLUG.encode() + b'"}'
        raw = envelope(feature_file.ROTATION_FORMAT, dup, self.old.sign(feature_file.ROTATION_PREFIX + dup))
        self.assertRefused(raw, 'bad_payload')

    def test_a_features_file_is_never_a_rotation_nor_the_reverse(self):
        features = feature_file.sign(self.old, client=SLUG, version=3, issued_at=NOW - 60, expires_at=NOW + DAY,
                                     enabled=['exams'])
        self.assertRefused(features, 'bad_format')
        with self.assertRaises(FeatureFileError) as cm:
            feature_file.verify(self.good, self.old.public_key(), client=SLUG, now=NOW)
        self.assertEqual(cm.exception.reason, 'bad_format')
        # the same bytes and signature under the other format: the domain prefix refuses both ways
        f_env, r_env = json.loads(features), json.loads(self.good)
        as_rotation = json.dumps({**f_env, 'format': feature_file.ROTATION_FORMAT}).encode()
        self.assertRefused(as_rotation, 'bad_signature')
        as_features = json.dumps({**r_env, 'format': feature_file.FORMAT}).encode()
        with self.assertRaises(FeatureFileError) as cm:
            feature_file.verify(as_features, self.old.public_key(), client=SLUG, now=NOW)
        self.assertEqual(cm.exception.reason, 'bad_signature')

    def test_a_trailing_newline_is_never_accepted(self):
        key = text(self.new)
        with self.assertRaises(FeatureFileError):
            feature_file.load_key_text_strict(key + '\n')
        self.assertFalse(feature_file.is_fingerprint(feature_file.fingerprint(self.new.public_key()) + '\n'))
        with self.assertRaises(ValueError):
            feature_file.b64url_decode('abcd\n')
        self.assertRefused(crafted(self.old, self.good, new_public_key=key + '\n'), 'bad_new_key')
        env = json.loads(self.good)
        self.assertRefused(json.dumps({**env, 'signature': env['signature'] + '\n'}).encode(), 'bad_encoding')
        from core import feature_verify
        self.assertIsNone(feature_verify.parse_count('5\n'))
        self.assertIsNone(frv._SHA256.match('a' * 64 + '\n'))
        self.assertIsNone(signer._KEY_TEXT.match(key + '\n'))

    def test_every_reason_is_listed(self):
        self.assertEqual(len(set(feature_file.ROTATION_REASONS)), len(feature_file.ROTATION_REASONS))


# ── the shared vector (control-plane PR #59) ──────────────────────────────────────────────────────────────────────

class SharedRotationVectorTests(SimpleTestCase):
    """The control plane's shared rotation vector, byte for byte (its backend/tests/features/rotation_vector/, PR #59;
    git blob ids checked against that PR's files when it was copied). The platform's verifier must accept it and
    agree on the fingerprints and the signed bytes."""
    SHA256 = {
        'features-new-key.json': '40f86bb5619e759c20d1e7539db2f4cb73d546a8191bfcf97390889a55df10d1',
        'new_public_key.txt': 'aeaef77e8f24f2f8595bc66b858b7f767afc6e0281da6c359e16baae007b894c',
        'old_public_key.txt': '554a871fe4c39b00954c27183537bc56e7a604ee9729f34bd21d2a2d588515b0',
        'rotation-one-byte-changed.json': 'd238ef2cd9418471ef0a46bff1ec57c62f99da6e831c00f7ab64f61325ac515a',
        'rotation.json': 'e0cdb7865ef37d0154370ec361d6cca0499399bb976a045ff07125e0887d01c2',
    }
    OLD_SEED = b'edtech-features test vector v1'        # the control plane's documented test seeds (public strings)
    NEW_SEED = b'edtech-features rotation vector v1'
    CLIENT = 'vector-client'
    ISSUED_AT = 1764800000
    EXPIRES_AT = ISSUED_AT + 7 * DAY
    NOW = ISSUED_AT + 60
    OLD_FP = 'sha256:fcf6b0fd417569d6d975bc5aa980a20b6cc685deeb7e37eef9ec3ca7c222f5ed'
    NEW_FP = 'sha256:8cbd66f5d5d2cb48b1539d81ee759c662381a78b7d8cf446efbadf3a1c0fe25e'
    CHANGED_AT = 98

    def read(self, name) -> bytes:
        return (VECTOR / name).read_bytes()

    def key(self, name):
        return feature_file.load_key_text_strict(self.read(name).decode().strip())

    def seed_key(self, seed: bytes) -> Ed25519PrivateKey:
        return Ed25519PrivateKey.from_private_bytes(hashlib.sha256(seed).digest())

    def test_the_committed_bytes_are_the_control_planes(self):
        self.assertEqual(sorted(p.name for p in VECTOR.iterdir()), sorted(self.SHA256))
        for name, digest in self.SHA256.items():
            with self.subTest(name):
                self.assertEqual(hashlib.sha256(self.read(name)).hexdigest(), digest)

    def test_only_public_material(self):
        seeds = [hashlib.sha256(s).digest() for s in (self.OLD_SEED, self.NEW_SEED)]
        for path in VECTOR.iterdir():
            raw = path.read_bytes()
            self.assertNotIn(b'PRIVATE', raw.upper())
            for seed in seeds:
                self.assertNotIn(seed, raw)
                self.assertNotIn(seed.hex().encode(), raw)
                self.assertNotIn(feature_file.b64url_encode(seed).encode(), raw)

    def test_the_platform_accepts_the_panels_rotation(self):
        r = feature_file.verify_rotation(self.read('rotation.json'), self.key('old_public_key.txt'),
                                         client=self.CLIENT, now=self.NOW)
        self.assertEqual(r, feature_file.RotationPayload(
            self.CLIENT, self.OLD_FP, feature_file.b64url_decode(self.read('new_public_key.txt').decode().strip()),
            self.NEW_FP, self.ISSUED_AT, self.ISSUED_AT, self.EXPIRES_AT))

    def test_same_fingerprints(self):
        self.assertEqual(feature_file.fingerprint(self.key('old_public_key.txt')), self.OLD_FP)
        self.assertEqual(feature_file.fingerprint(self.key('new_public_key.txt')), self.NEW_FP)
        self.assertEqual(feature_file.fingerprint(self.seed_key(self.OLD_SEED).public_key()), self.OLD_FP)
        self.assertEqual(feature_file.fingerprint(self.seed_key(self.NEW_SEED).public_key()), self.NEW_FP)

    def test_same_signed_bytes(self):
        raw = self.read('rotation.json')
        payload = payload_of(raw)
        data = json.loads(payload)
        self.assertEqual(payload, feature_file.rotation_payload_bytes(**data))   # canonical, as the platform builds it
        signed = feature_file.rotation_signed_bytes(payload)
        self.assertEqual(signed, b'edtech-features-rotation/1\n' + payload)
        self.key('old_public_key.txt').verify(feature_file.b64url_decode(json.loads(raw)['signature']), signed)
        # and the platform's own signer, from the same test keys, writes the very same file
        mine = feature_file.sign_rotation(self.seed_key(self.OLD_SEED), client=self.CLIENT,
                                          new_public_key=self.seed_key(self.NEW_SEED).public_key(),
                                          issued_at=self.ISSUED_AT, expires_at=self.EXPIRES_AT)
        self.assertEqual(mine, raw)

    def test_one_byte_changed_is_refused(self):
        good, changed = self.read('rotation.json'), self.read('rotation-one-byte-changed.json')
        self.assertEqual([i for i in range(len(good)) if good[i] != changed[i]], [self.CHANGED_AT])
        with self.assertRaises(FeatureFileError) as cm:
            feature_file.verify_rotation(changed, self.key('old_public_key.txt'), client=self.CLIENT, now=self.NOW)
        self.assertEqual(cm.exception.reason, 'bad_signature')

    def test_the_paired_file_verifies_with_the_new_key_only(self):
        paired = self.read('features-new-key.json')
        p = feature_file.verify(paired, self.key('new_public_key.txt'), client=self.CLIENT, now=self.NOW)
        self.assertEqual((p.version, p.enabled), (self.ISSUED_AT + 1, ('interactive_questions', 'lecture_chapters')))
        with self.assertRaises(FeatureFileError):
            feature_file.verify(paired, self.key('old_public_key.txt'), client=self.CLIENT, now=self.NOW)

    def test_the_installers_verifier_takes_the_pair_in_one_call(self):
        rot, paired = self.read('rotation.json'), self.read('features-new-key.json')
        d = frv.decide(rot, paired, self.key('old_public_key.txt'), client=self.CLIENT, now=self.NOW,
                       state_issued_at='absent', state_sha256=None, floor='0', marker='absent', installed_version=0,
                       installed_sha256=None)
        self.assertEqual((d.decision, d.reason), ('rotate', ''))
        self.assertEqual(d.sha256, self.SHA256['rotation.json'])
        self.assertEqual(d.paired, f'install - {self.ISSUED_AT + 1} {self.SHA256["features-new-key.json"]} - 0')


    INSTALLER = Path(__file__).resolve().parents[2] / 'scripts' / 'server' / 'features-install.sh'
    SPLIT = """n=$(grep -a -n -m 1 -x '}' "$1" | cut -d: -f1)
[[ $n =~ ^[0-9]+$ ]] || exit 3
head -n "$n" "$1" > "$2"; tail -n +"$((n + 1))" "$1" > "$3"
"""

    def test_the_installers_framing_splits_the_shared_vector_pair(self):
        """`features rotate` reads the rotation file's bytes then the paired file's bytes, verbatim, no separator; the
        rotation ends at its first line that is exactly "}" (the signer's indent=2 output). Split the panel's own pair
        exactly as scripts/server/features-install.sh does, and verify the parts in one call."""
        import shutil
        import subprocess
        import tempfile
        script = self.INSTALLER.read_text()
        self.assertIn("n=$(grep -a -n -m 1 -x '}' \"$WORK/input\" | cut -d: -f1)", script)
        self.assertIn('head -n "$n" "$WORK/input" > "$WORK/rotation"; tail -n +"$((n + 1))" "$WORK/input" > '
                      '"$WORK/paired"', script)
        rot, paired = self.read('rotation.json'), self.read('features-new-key.json')
        # The same rule in Python: up to and including the first line that is exactly b"}".
        joined = rot + paired
        end = joined.split(b'\n').index(b'}')
        head = b'\n'.join(joined.split(b'\n')[:end + 1]) + b'\n'
        self.assertEqual((head, joined[len(head):]), (rot, paired))
        bash = shutil.which('bash')
        if bash:   # and with the installer's own shell commands
            with tempfile.TemporaryDirectory() as tmp:
                src, r, q = (os.path.join(tmp, n) for n in ('input', 'rotation', 'paired'))
                Path(src).write_bytes(joined)
                subprocess.run([bash, '-c', self.SPLIT, 'split', src, r, q], check=True,
                               env={'LC_ALL': 'C', 'PATH': '/usr/bin:/bin'})
                self.assertEqual((Path(r).read_bytes(), Path(q).read_bytes()), (rot, paired))
        d = frv.decide(head, joined[len(head):], self.key('old_public_key.txt'), client=self.CLIENT, now=self.NOW,
                       state_issued_at='absent', state_sha256=None, floor='0', marker='absent', installed_version=0,
                       installed_sha256=None)
        self.assertEqual((d.decision, d.sha256), ('rotate', self.SHA256['rotation.json']))
        self.assertEqual(d.paired.split()[3], self.SHA256['features-new-key.json'])

# ── the installer's in-image verifier ─────────────────────────────────────────────────────────────────────────────

class RotationVerifyTests(SimpleTestCase):
    def setUp(self):
        self.old = Ed25519PrivateKey.generate()
        self.new = Ed25519PrivateKey.generate()
        self.rot = rotation(self.old, self.new)
        self.sha = hashlib.sha256(self.rot).hexdigest()

    def paired(self, key=None, version=5, client=SLUG):
        return feature_file.sign(key or self.new, client=client, version=version, issued_at=NOW - 60,
                                 expires_at=NOW + 30 * DAY, enabled=['exams'])

    def decide(self, rot=None, paired=None, *, trusted=None, state='absent', state_sha=None, floor='0',
               marker='absent', installed_version=0, installed_sha256=None):
        return frv.decide(self.rot if rot is None else rot, paired, (trusted or self.old).public_key(), client=SLUG,
                          now=NOW, state_issued_at=state, state_sha256=state_sha, floor=floor, marker=marker,
                          installed_version=installed_version, installed_sha256=installed_sha256)

    def test_rotate_alone(self):
        d = self.decide()
        fp_old, fp_new = feature_file.fingerprint(self.old.public_key()), feature_file.fingerprint(self.new.public_key())
        self.assertEqual(d.line(), f'rotate - {self.sha} {NOW - 60} {fp_old} {fp_new} {text(self.new)} absent - - - - 0')
        self.assertEqual(len(d.line().split()), 13)

    def test_rotate_with_the_paired_file(self):
        paired = self.paired(version=5)
        d = self.decide(paired=paired, floor='4', installed_version=4, installed_sha256='a' * 64)
        self.assertEqual(d.decision, 'rotate')
        self.assertEqual(d.paired, f'install - 5 {hashlib.sha256(paired).hexdigest()} - 0')

    def test_a_paired_file_refused_refuses_the_rotation(self):
        for paired, floor, inner in ((self.paired(key=self.old), '0', 'bad_signature'),
                                     (self.paired(version=3), '4', 'older_version'),
                                     (self.paired(client='another'), '0', 'wrong_client')):
            with self.subTest(inner):
                d = self.decide(paired=paired, floor=floor)
                self.assertEqual((d.decision, d.reason), ('refused', 'paired_refused'))
                self.assertTrue(d.paired.startswith(f'refused {inner} '), d.paired)

    def test_a_refused_rotation_skips_the_paired_file(self):
        paired = self.paired()
        d = self.decide(paired=paired, trusted=self.new)
        self.assertEqual((d.decision, d.reason), ('refused', 'bad_signature'))
        self.assertEqual(d.paired, f'skipped - - {hashlib.sha256(paired).hexdigest()} - 0')
        self.assertEqual(d.line().split()[3:7], ['-'] * 4)

    def test_rotation_state(self):
        other = 'b' * 64
        self.assertEqual(self.decide(state=str(NOW - 61), state_sha=other).decision, 'rotate')
        self.assertEqual(self.decide(state=str(NOW - 60), state_sha=other).reason, 'rotation_rollback')
        for bad in ('unreadable', '', 'x', '-1', str(2 ** 63), f'{NOW - 61}\n'):
            with self.subTest(bad):
                self.assertEqual(self.decide(state=bad, state_sha=other).reason, 'state_unreadable')

    def test_rotation_state_is_both_values_or_neither(self):
        self.assertEqual(self.decide(state='absent', state_sha=self.sha).reason, 'state_unreadable')
        self.assertEqual(self.decide(state='absent', state_sha='b' * 64).reason, 'state_unreadable')
        self.assertEqual(self.decide(state=str(NOW - 61), state_sha=None).reason, 'state_unreadable')
        self.assertEqual(self.decide(state='absent', state_sha=None).decision, 'rotate')

    def test_unchanged_needs_the_states_issued_at(self):
        for state in (str(NOW - 59), str(NOW - 61)):
            with self.subTest(state):
                d = self.decide(trusted=self.new, state=state, state_sha=self.sha)
                self.assertEqual((d.decision, d.reason), ('refused', 'rotation_rollback'))

    def test_unchanged_prints_the_key_trusted_now(self):
        d = self.decide(trusted=self.new, state=str(NOW - 60), state_sha=self.sha)
        self.assertEqual(d.line().split()[6], text(self.new))

    def faked(self, **changes) -> bytes:
        """A rotation-shaped file with a junk signature: never verified, only its sha256 is put in the state
        (the security review's case)."""
        data = json.loads(payload_of(self.rot)) | changes
        payload = json.dumps(data, separators=(',', ':'), sort_keys=True).encode()
        return envelope(feature_file.ROTATION_FORMAT, payload, b'x' * 64)

    def test_a_faked_file_with_a_matching_state_sha256_prints_nothing_of_its_own(self):
        attacker = Ed25519PrivateKey.generate()
        trusted_fp = feature_file.fingerprint(self.new.public_key())
        cases = [
            ({'new_public_key': text(attacker), 'new_fingerprint': trusted_fp}, 'bad_new_key'),
            ({'new_public_key': text(attacker) + '\nunchanged - x', 'new_fingerprint': trusted_fp}, 'bad_new_key'),
            ({'old_fingerprint': 'sha256:' + 'a' * 64 + '\nrotate'}, 'bad_payload'),
            ({'old_fingerprint': 'anything'}, 'bad_payload'),
            ({'issued_at': '1764800000\nrotate'}, 'bad_payload'),
            ({'issued_at': NOW - 60, 'not_before': NOW + 10 * DAY}, 'bad_payload'),
            ({'client': 'another'}, 'wrong_client'),
        ]
        for changes, reason in cases:
            with self.subTest(changes):
                raw = self.faked(**changes)
                sha = hashlib.sha256(raw).hexdigest()
                d = frv.decide(raw, None, self.new.public_key(), client=SLUG, now=NOW, state_issued_at=str(NOW - 60),
                               state_sha256=sha, floor='0', marker='absent', installed_version=0,
                               installed_sha256=None)
                self.assertEqual((d.decision, d.reason), ('refused', reason))
                line = d.line()
                self.assertNotIn('\n', line)
                self.assertEqual(len(line.split(' ')), 13)
                self.assertNotIn(text(attacker), line)
                # and through the command line: exactly one line
                code, out = self.run_main(self.argv(len(raw), key=text(self.new), **{
                    'state-issued-at': str(NOW - 60), 'state-sha256': sha}), raw)
                self.assertEqual(out.count('\n'), 1, out)
                self.assertEqual(out.split()[:2], ['refused', reason])
                self.assertNotIn(text(attacker), out)

    def test_a_faked_file_naming_the_trusted_key_itself_is_only_ever_unchanged(self):
        """A junk-signed file that is otherwise well-formed and names the trusted key: the state's sha256 makes
        it a retry, and what is printed is the trusted key, i.e. nothing new is ever installed."""
        raw = self.faked()
        d = frv.decide(raw, None, self.new.public_key(), client=SLUG, now=NOW, state_issued_at=str(NOW - 60),
                       state_sha256=hashlib.sha256(raw).hexdigest(), floor='0', marker='absent',
                       installed_version=0, installed_sha256=None)
        self.assertEqual(d.decision, 'unchanged')
        self.assertEqual(d.line().split()[5:7], [feature_file.fingerprint(self.new.public_key()), text(self.new)])

    def test_a_faked_retry_with_old_fingerprint_equal_to_new_is_same_key(self):
        """The `unchanged` re-read has no trusted key, so same_key compares the two fingerprints itself (re-verify of
        #165): a forged state naming a self-rotation is refused, never `unchanged`."""
        trusted_fp = feature_file.fingerprint(self.new.public_key())
        raw = self.faked(old_fingerprint=trusted_fp)
        d = frv.decide(raw, None, self.new.public_key(), client=SLUG, now=NOW, state_issued_at=str(NOW - 60),
                       state_sha256=hashlib.sha256(raw).hexdigest(), floor='0', marker='absent',
                       installed_version=0, installed_sha256=None)
        self.assertEqual((d.decision, d.reason), ('refused', 'same_key'))
        with self.assertRaises(feature_file.FeatureFileError) as ctx:
            feature_file.rotation_fields(json.loads(payload_of(raw)), client=SLUG)
        self.assertEqual(ctx.exception.reason, 'same_key')

    def test_line_is_always_one_well_formed_line(self):
        bad = feature_file.RotationPayload(SLUG, 'sha256:x\ny', b'\0' * 32, 'fp', 1, 1, 2)
        line = frv.RotationDecision('unchanged', '', 'a' * 64, bad).line()
        self.assertEqual(line, f'refused bad_payload {"a" * 64} - - - - absent - - - - 0')
        line = frv.RotationDecision('rotate', '', 'a' * 64, None, paired='install - 5\nx').line()
        self.assertTrue(line.startswith('refused bad_payload'))

    def test_the_same_file_again_after_a_lost_result_is_unchanged(self):
        paired = self.paired(version=5)
        psha = hashlib.sha256(paired).hexdigest()
        d = self.decide(paired=paired, trusted=self.new, state=str(NOW - 60), state_sha=self.sha, floor='5',
                        installed_version=5, installed_sha256=psha)
        self.assertEqual((d.decision, d.reason), ('unchanged', ''))
        self.assertEqual(d.paired, f'unchanged - 5 {psha} - 0')
        self.assertEqual(self.decide(trusted=self.new, state=str(NOW - 60), state_sha=self.sha).decision, 'unchanged')

    def test_the_same_file_once_the_trust_moved_on_is_a_replay(self):
        third = Ed25519PrivateKey.generate()
        d = self.decide(trusted=third, state=str(NOW - 60), state_sha=self.sha)
        self.assertEqual((d.decision, d.reason), ('refused', 'rotation_rollback'))

    def test_a_rotation_back_then_a_replay(self):
        """A→B, then B→A (later), then the A→B file again: its old_fingerprint matches A again, the state refuses."""
        back = rotation(self.new, self.old, issued_at=NOW)
        self.assertEqual(self.decide(back, trusted=self.new, state=str(NOW - 60), state_sha=self.sha).decision,
                         'rotate')
        d = self.decide(trusted=self.old, state=str(NOW), state_sha=hashlib.sha256(back).hexdigest())
        self.assertEqual((d.decision, d.reason), ('refused', 'rotation_rollback'))

    # ── the command line ────────────────────────────────────────────────────
    def run_main(self, argv, stdin: bytes):
        out = io.StringIO()
        fake_stdin = mock.Mock()
        fake_stdin.buffer = io.BytesIO(stdin)
        with mock.patch.object(frv.sys, 'stdin', fake_stdin), contextlib.redirect_stdout(out), \
                mock.patch.object(frv.time, 'time', return_value=NOW):
            code = frv.main(argv)
        return code, out.getvalue()

    def argv(self, length, *, key=None, **kw):
        opts = {'client': SLUG, 'trusted-key': key or text(self.old), 'rotation-length': str(length),
                'state-issued-at': 'absent', 'state-sha256': '-', 'floor': '0', 'marker': 'absent',
                'installed-version': '0', 'installed-sha256': '-'} | kw
        return ['check'] + [f'--{k}={v}' for k, v in opts.items()]

    def test_main_one_line(self):
        paired = self.paired()
        code, out = self.run_main(self.argv(len(self.rot)), self.rot + paired)
        self.assertEqual(code, 0)
        self.assertEqual(out.count('\n'), 1)
        fields = out.split()
        self.assertEqual((fields[0], fields[1], fields[2], fields[7]), ('rotate', '-', self.sha, 'install'))
        self.assertEqual(fields[6], text(self.new))
        code, out = self.run_main(self.argv(len(self.rot)), self.rot)
        self.assertTrue(out.rstrip().endswith('absent - - - - 0'), out)

    def test_main_a_key_starting_with_a_dash(self):
        while not text(self.old).startswith('-'):
            self.old = Ed25519PrivateKey.generate()
        self.rot = rotation(self.old, self.new)
        code, out = self.run_main(self.argv(len(self.rot)), self.rot)
        self.assertEqual(out.split()[0], 'rotate', out)

    def test_main_bad_key(self):
        code, out = self.run_main(self.argv(len(self.rot), key='junk'), self.rot)
        self.assertEqual(out.split()[:2], ['refused', 'bad_public_key'])

    def test_main_oversize_parts(self):
        big = b' ' * (feature_file.MAX_FILE_BYTES + 1)
        code, out = self.run_main(self.argv(len(big)), big)
        self.assertEqual(out.split()[:2], ['refused', 'too_large'])
        code, out = self.run_main(self.argv(len(self.rot)), self.rot + big + b'more')
        self.assertEqual(out.split()[:2], ['refused', 'paired_refused'])
        self.assertEqual(out.split()[7:9], ['refused', 'too_large'])

    def test_main_refuses_abbreviated_options(self):
        argv = self.argv(len(self.rot))
        argv = [a.replace('--trusted-key=', '--trusted=') for a in argv]
        with self.assertRaises(SystemExit) as cm, contextlib.redirect_stderr(io.StringIO()):
            self.run_main(argv, self.rot)
        self.assertEqual(cm.exception.code, 2)

    def test_the_features_verifier_refuses_abbreviated_options_too(self):
        from core import feature_verify as fv
        argv = ['check', f'--client={SLUG}', f'--public={text(self.old)}', '--floor=0', '--marker=absent',
                '--installed-version=0', '--installed-sha256=-']
        with self.assertRaises(SystemExit) as cm, contextlib.redirect_stderr(io.StringIO()), \
                mock.patch.object(fv.sys, 'stdin', mock.Mock(buffer=io.BytesIO(b'x'))):
            fv.main(argv)
        self.assertEqual(cm.exception.code, 2)

    def test_main_bad_arguments(self):
        for kw in ({'rotation-length': '0'}, {'rotation-length': 'x'},
                   {'rotation-length': str(feature_file.MAX_FILE_BYTES + 2)}, {'state-sha256': 'zz'},
                   {'installed-version': 'x'}, {'installed-sha256': 'zz'}, {'client': ''}):
            with self.subTest(kw), self.assertRaises(SystemExit) as cm, contextlib.redirect_stderr(io.StringIO()):
                self.run_main(self.argv(len(self.rot), **kw), self.rot)
            self.assertEqual(cm.exception.code, 2)
        with self.assertRaises(SystemExit) as cm, contextlib.redirect_stderr(io.StringIO()):
            self.run_main(self.argv(len(self.rot) + 1), self.rot)   # stdin shorter than the rotation
        self.assertEqual(cm.exception.code, 2)

    def test_pure_module(self):
        source = Path(frv.__file__).read_text()
        for word in ('django', 'open(', 'socket', 'subprocess'):
            self.assertNotIn(word, source)


# ── the runtime's trusted key ─────────────────────────────────────────────────────────────────────────────────────

class _TrustBase(_FeaturesBase):
    def setUp(self):
        super().setUp()
        self.new = Ed25519PrivateKey.generate()
        self.dir = self.path.parent

    def put(self, name, content: str):
        tmp = self.dir / f'.{name}.tmp'
        tmp.write_text(content)
        os.replace(tmp, self.dir / name)

    def rotate_to(self, key, *, marker=True):
        self.put('trusted_key.pub', text(key) + '\n')
        if marker:
            self.put('rotated', feature_file.fingerprint(key.public_key()) + '\n')

    def assertInconsistent(self, fragment=''):
        with self.assertRaises(feature_trust.TrustError) as cm:
            feature_trust.trusted_public_key()
        self.assertEqual(cm.exception.reason, 'trust_inconsistent')
        self.assertIn(fragment, cm.exception.detail)


class TrustedKeyTests(_TrustBase):
    def test_never_rotated_uses_the_env_key(self):
        t = feature_trust.trusted_public_key()
        self.assertEqual((t.source, t.fingerprint), ('env', feature_file.fingerprint(self.key.public_key())))

    def test_env_empty_or_invalid(self):
        self.configure(public_key='')
        self.assertEqual((feature_trust.trusted_public_key().key, feature_trust.trusted_public_key().problem),
                         (None, 'empty'))
        self.configure(public_key='junk')
        self.assertEqual(feature_trust.trusted_public_key().problem, 'bad_public_key')

    def test_no_flags_path_uses_the_env_key(self):
        self.configure(path='')
        self.assertEqual(feature_trust.trusted_public_key().source, 'env')

    def test_rotated_with_a_matching_key_file(self):
        self.rotate_to(self.new)
        t = feature_trust.trusted_public_key()
        self.assertEqual((t.source, t.fingerprint), ('rotated', feature_file.fingerprint(self.new.public_key())))

    def test_the_marker_without_the_key_file(self):
        self.put('rotated', feature_file.fingerprint(self.new.public_key()) + '\n')
        self.assertInconsistent('trusted_key.pub is missing')

    def test_a_key_file_with_another_fingerprint(self):
        self.put('trusted_key.pub', text(self.new) + '\n')
        self.put('rotated', feature_file.fingerprint(self.key.public_key()) + '\n')
        self.assertInconsistent('does not match')

    def test_the_key_file_without_the_marker_is_used_with_a_warning(self):
        self.rotate_to(self.new, marker=False)
        with self.assertLogs('features', level='WARNING') as logs:
            t = feature_trust.trusted_public_key()
        self.assertEqual((t.source, t.fingerprint), ('unmarked', feature_file.fingerprint(self.new.public_key())))
        self.assertIn('trust marker missing', logs.output[0])
        with self.assertNoLogs('features', level='WARNING'):   # once
            feature_trust.trusted_public_key()

    def test_junk(self):
        for key_text, marker, fragment in (
                ('junk\n', None, 'does not hold a public key'),
                (text(self.new) + '=\n', None, 'does not hold a public key'),
                (text(self.new) + '\n\n', None, 'not one line'),
                (' ' + text(self.new) + '\n', None, 'not one line'),
                (text(self.new) + '\n', 'sha256:xyz\n', 'does not hold a fingerprint'),
                (text(self.new) + '\n', '', 'does not hold a fingerprint'),
                ('\xe9' + text(self.new)[1:], None, 'ASCII'),
                ('A' * 300, None, 'larger than')):
            with self.subTest(key_text=key_text, marker=marker):
                for name in ('trusted_key.pub', 'rotated'):
                    (self.dir / name).unlink(missing_ok=True)
                (self.dir / 'trusted_key.pub').write_bytes(key_text.encode('latin-1'))
                if marker is not None:
                    self.put('rotated', marker)
                self.assertInconsistent(fragment)

    def test_symlinks_are_never_followed(self):
        real = self.dir / 'elsewhere.pub'
        real.write_text(text(self.new) + '\n')
        (self.dir / 'trusted_key.pub').symlink_to(real)
        self.assertInconsistent('symbolic link')
        (self.dir / 'trusted_key.pub').unlink()
        self.put('trusted_key.pub', text(self.new) + '\n')
        marker = self.dir / 'elsewhere-marker'
        marker.write_text(feature_file.fingerprint(self.new.public_key()) + '\n')
        (self.dir / 'rotated').symlink_to(marker)
        self.assertInconsistent('symbolic link')

    def test_a_folder_or_fifo_is_not_a_trust_file(self):
        (self.dir / 'trusted_key.pub').mkdir()
        self.assertInconsistent('not a regular file')
        (self.dir / 'trusted_key.pub').rmdir()
        os.mkfifo(self.dir / 'trusted_key.pub')
        self.assertInconsistent('not a regular file')

    def test_unreadable(self):
        if os.geteuid() == 0:
            self.skipTest('root reads a mode 000 file')
        self.rotate_to(self.new)
        os.chmod(self.dir / 'trusted_key.pub', 0)
        self.addCleanup(os.chmod, self.dir / 'trusted_key.pub', 0o644)
        self.assertInconsistent('cannot be read')

    def test_temp_and_other_names_are_ignored(self):
        for name in ('.trusted_key.pub.tmp', '.rotated.tmp', 'trusted_key.pub.old', 'rotated~', 'old_key.pub'):
            (self.dir / name).write_text(text(self.new) + '\n')
        self.assertEqual(feature_trust.trusted_public_key().source, 'env')


class RuntimeTrustTests(_TrustBase):
    def test_a_rotation_takes_effect_within_the_cache_time_with_no_restart(self):
        self.write(self.signed(enabled=['lecture_chapters'], version=1))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        self.rotate_to(self.new)
        self.tick()
        self.assertAllOff('rejected: bad_signature')            # the old-key file no longer verifies
        self.write(self.signed(enabled=['lecture_chapters'], version=2, key=self.new))
        self.tick()
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})

    def test_the_trust_files_alone_changing_are_seen(self):
        self.rotate_to(self.new)
        self.write(self.signed(version=1, key=self.new))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        (self.dir / 'trusted_key.pub').unlink()                 # the flags file itself is untouched
        self.tick()
        self.assertAllOff('features trust is inconsistent')

    def test_a_correct_env_key_never_rescues_an_inconsistent_folder(self):
        self.write(self.signed(version=1))                      # signed by the env key
        self.put('rotated', feature_file.fingerprint(self.new.public_key()) + '\n')
        with self.assertLogs('features', level='CRITICAL') as logs:
            self.assertEqual(fe.enabled_features(), frozenset())
        self.assertIn('features trust is inconsistent', logs.output[0])
        self.assertEqual(fe.file_state()['state'], 'invalid')

    def test_unmarked_key_file_is_preferred_to_the_env(self):
        self.write(self.signed(version=1))                      # env key
        self.rotate_to(self.new, marker=False)
        with self.assertLogs('features', level='WARNING'):
            self.assertEqual(fe.enabled_features(), frozenset())
        self.write(self.signed(version=2, key=self.new))
        self.tick()
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})

    def test_file_report_reads_the_same_trust(self):
        self.write(self.signed(version=1, key=self.new))
        self.assertEqual(feature_deploy.file_report(now=NOW).reason, 'bad_signature')
        self.rotate_to(self.new)
        self.assertEqual(feature_deploy.file_report(now=NOW).state, 'valid')
        (self.dir / 'trusted_key.pub').unlink()
        report = feature_deploy.file_report(now=NOW)
        self.assertEqual(report.state, 'invalid')
        self.assertIn('trust_inconsistent', report.reason)

    def status(self):
        out = io.StringIO()
        with mock.patch('core.management.commands.features_status.time.time', return_value=NOW):
            try:
                call_command('features_status', stdout=out)
                code = 0
            except SystemExit as exc:
                code = exc.code
        return code, out.getvalue()

    def test_features_status_trust_line(self):
        self.write(self.signed(version=1, expires_at=NOW + 200 * DAY))
        code, out = self.status()
        self.assertEqual(code, 0, out)
        self.assertIn(f'trust:      env {feature_file.fingerprint(self.key.public_key())}', out)
        self.rotate_to(self.new)
        self.write(self.signed(version=2, key=self.new, expires_at=NOW + 200 * DAY))
        code, out = self.status()
        self.assertEqual(code, 0, out)
        self.assertIn(f'trust:      rotated {feature_file.fingerprint(self.new.public_key())}', out)
        self.assertNotIn('public key', out)
        self.assertNotIn(text(self.new), out)

    def test_features_status_exit_1_when_inconsistent_with_or_without_a_file(self):
        self.put('rotated', feature_file.fingerprint(self.new.public_key()) + '\n')
        for present in (False, True):
            with self.subTest(file=present):
                if present:
                    self.write(self.signed(version=1))
                code, out = self.status()
                self.assertEqual(code, 1, out)
                self.assertIn('trust:      INCONSISTENT', out)
                self.assertIn('trust_inconsistent', out)


@override_settings(REDIS_URL='', HEALTH_TOKEN='h' * 40, APP_VERSION='1.2.3')
class HealthTrustTests(_TrustBase):
    PUBLIC = {'HTTP_X_FORWARDED_FOR': '203.0.113.7', 'HTTP_X_REAL_IP': '203.0.113.7'}

    def detailed(self):
        return self.client.get('/api/health/', HTTP_X_HEALTH_TOKEN='h' * 40, **self.PUBLIC).json()['features']

    def test_the_fingerprint_of_the_key_actually_trusted(self):
        block = self.detailed()
        self.assertEqual((block['trust_source'], block['trusted_fingerprint']),
                         ('env', feature_file.fingerprint(self.key.public_key())))
        self.rotate_to(self.new)
        self.tick()   # the health block reads the trust cached with the verdict (CACHE_SECONDS)
        block = self.detailed()
        self.assertEqual((block['trust_source'], block['trusted_fingerprint']),
                         ('rotated', feature_file.fingerprint(self.new.public_key())))

    def test_inconsistent(self):
        self.put('rotated', feature_file.fingerprint(self.new.public_key()) + '\n')
        block = self.detailed()
        self.assertEqual((block['trust_source'], block['trusted_fingerprint'], block['valid']),
                         ('inconsistent', None, False))

    def test_never_the_key_and_not_in_the_public_answer(self):
        self.rotate_to(self.new)
        body = self.client.get('/api/health/', HTTP_X_HEALTH_TOKEN='h' * 40, **self.PUBLIC).content.decode()
        self.assertNotIn(text(self.new), body)
        self.assertEqual(self.client.get('/api/health/', **self.PUBLIC).json(), {'status': 'ok'})


# ── the signing script's --rotation ───────────────────────────────────────────────────────────────────────────────

class SignRotationScriptTests(_TmpDir, SimpleTestCase):
    def setUp(self):
        self.dir = self.make_tmp()
        with contextlib.redirect_stdout(io.StringIO()):
            signer.main(['keygen', '--out', str(self.dir / 'key')])
        self.key = str(self.dir / 'key' / signer.KEY_NAME)
        self.pem_body = ''.join(Path(self.key).read_text().splitlines()[1:-1])
        self.old_public = signer._load_private_key(self.key).public_key()
        self.new = Ed25519PrivateKey.generate()
        self.client_slug = a_client()
        self.out = self.dir / 'signed' / 'rotation.json'

    def run_main(self, *args) -> tuple[int, str]:
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            try:
                code = signer.main(list(args))
            except SystemExit as exc:
                code = exc.code
        out = stdout.getvalue() + stderr.getvalue()
        self.assertNotIn(self.pem_body, out, 'the private key must never be printed')
        self.assertNotIn('PRIVATE KEY', out)
        return code, out

    def rotate(self, *extra, new=None, out=None):
        return self.run_main('sign', '--key', self.key, '--client', self.client_slug,
                             f'--rotation={new if new is not None else text(self.new)}', '--out',
                             str(out or self.out), *extra)

    def test_output_verifies(self):
        code, out = self.rotate()
        self.assertEqual(code, 0, out)
        raw = self.out.read_bytes()
        r = feature_file.verify_rotation(raw, self.old_public, client=self.client_slug, now=time.time())
        self.assertEqual(r.new_public_key_text, text(self.new))
        self.assertEqual(r.expires_at - r.issued_at, 7 * DAY)
        self.assertEqual(stat.S_IMODE(self.out.stat().st_mode), 0o644)
        self.assertIn(f'old fingerprint: {feature_file.fingerprint(self.old_public)}', out)
        self.assertIn(f'new fingerprint: {feature_file.fingerprint(self.new.public_key())}', out)
        self.assertIn(f'sha256: {hashlib.sha256(raw).hexdigest()}', out)
        self.assertNotIn(text(self.new), out)

    def test_the_new_key_from_a_file(self):
        keyfile = self.dir / 'new.pub'
        keyfile.write_text(text(self.new) + '\n')
        code, out = self.rotate(new=str(keyfile))
        self.assertEqual(code, 0, out)

    def test_a_file_holding_anything_else_is_refused_unquoted(self):
        code, out = self.rotate(new=self.key)                     # the PEM private key itself
        self.assertEqual(code, 2, out)
        self.assertIn('does not hold one public key', out)

    def test_lifetime(self):
        code, out = self.rotate('--lifetime-days', '2')
        self.assertEqual(code, 0, out)
        r = feature_file.verify_rotation(self.out.read_bytes(), self.old_public, client=self.client_slug,
                                         now=time.time())
        self.assertEqual(r.expires_at - r.issued_at, 2 * DAY)
        for bad in ('8', '0'):
            with self.subTest(bad):
                code, out = self.rotate('--lifetime-days', bad, '--force')
                self.assertEqual(code, 2, out)
                self.assertIn('--lifetime-days', out)

    def test_refusals(self):
        old_text = feature_file.public_key_text(self.old_public)
        cases = [
            ((), {'new': old_text}, 'a rotation needs a new key'),
            ((), {'new': feature_file.b64url_encode(b'x' * 31)}, '--rotation'),
            ((), {'new': 'A' * 43 + '='}, '--rotation'),
            (('--version', '3'), {}, 'drop --version'),
            (('--expires-days', '3'), {}, 'drop --expires-days'),
            (('--previous', str(self.dir / 'x')), {}, 'drop --previous'),
            ((), {'out': self.key}, 'signing key itself'),
        ]
        for extra, kw, fragment in cases:
            with self.subTest(fragment):
                code, out = self.rotate(*extra, **kw)
                self.assertEqual(code, 2, out)
                self.assertIn(fragment, out)
        self.assertFalse(self.out.exists())

    def test_an_existing_out_needs_force(self):
        self.out.parent.mkdir(parents=True)
        self.out.write_text('old')
        code, out = self.rotate()
        self.assertEqual((code, self.out.read_text()), (2, 'old'))
        self.assertIn('--force', out)
        code, out = self.rotate('--force')
        self.assertEqual(code, 0, out)

    def test_not_with_enable_or_all(self):
        for extra in (('--enable', 'exams'), ('--all',)):
            with self.subTest(extra):
                code, _ = self.rotate(*extra)
                self.assertEqual(code, 2)
        self.assertFalse(self.out.exists())

    def test_lifetime_days_is_for_rotation_only(self):
        code, out = self.run_main('sign', '--key', self.key, '--client', self.client_slug, '--version', '1',
                                  '--enable', 'exams', '--lifetime-days', '3', '--out', str(self.out))
        self.assertEqual(code, 2, out)
        self.assertIn('--lifetime-days is for --rotation only', out)

    def test_a_flags_file_still_needs_a_version(self):
        code, out = self.run_main('sign', '--key', self.key, '--client', self.client_slug, '--enable', 'exams',
                                  '--out', str(self.out))
        self.assertEqual(code, 2, out)
        self.assertIn('--version is required', out)
