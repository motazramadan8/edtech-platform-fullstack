"""The payment and contact details changed from the control panel: only those two blocks of the file may change."""
import base64
import io
import json
import os
import random
from datetime import timedelta
from unittest import mock

from django.core.management import call_command
from django.test import SimpleTestCase
from django.utils import timezone

from core import client_config_edit as cce
from core.client_config import validate
from core.management.commands.client_config_edit import Command, open_timed_exams
from core.testing import BaseAPITest, Factory
from courses.models import AssessmentStart

FILE = '''{
  "flags": {"ui_v2": true,   "staff_ui_v2": true},
  "settings": {
    "brand_name": "Ab\\u0643 \u0643",
    "payment": {"instapay": "old@instapay", "wallet": ""},
    "currency": "EGP"
  }
}
'''
CONTACT = {'phone': '+20 101 234 5678', 'whatsapp': '+201012345678', 'email': 'a@b.eg', 'address': 'شارع 1', 'address_en': None}
PAYMENT = {'instapay': 'new@instapay', 'wallet': '01012345678', 'instructions': 'حوّل ثم\nارفع الصورة'}
NONE = {'payment': dict.fromkeys(cce.BLOCKS['payment']), 'contact': dict.fromkeys(cce.BLOCKS['contact'])}


def wanted(payment=PAYMENT, contact=CONTACT):
    return cce.clean({'payment': payment, 'contact': contact})


class EditTests(SimpleTestCase):
    def test_only_the_two_blocks_change(self):
        new = cce.edit(FILE.encode(), wanted()).decode()
        self.assertEqual(cce.blocks_of(json.loads(new)), wanted())
        self.assertIn('  "flags": {"ui_v2": true,   "staff_ui_v2": true},\n', new)
        self.assertIn('    "brand_name": "Ab\\u0643 \u0643",\n    "payment": {', new)   # not even its escapes are rewritten
        self.assertIn('    "currency": "EGP",\n    "contact": {', new)
        self.assertTrue(new.endswith('}\n  }\n}\n'))

    def test_going_back_gives_the_same_bytes(self):
        """Old values in again: beside the two blocks nothing moved on the way there and back."""
        plain = FILE.replace('    "payment": {"instapay": "old@instapay", "wallet": ""},\n', '')
        there = cce.edit(plain.encode(), wanted())
        self.assertEqual(cce.edit(there, NONE).decode(), plain)

    def test_same_values_are_the_same_file(self):
        same = {'payment': {'instapay': ' old@instapay ', 'wallet': None, 'instructions': ''}, 'contact': NONE['contact']}
        self.assertEqual(cce.edit(FILE.encode(), cce.clean(same)), FILE.encode())

    def test_every_shape_of_file(self):
        """Random spacing, key order and missing parts: the result always reads back, and the rest is untouched."""
        rng = random.Random(391)
        for n in range(400):
            settings = {k: v for k, v in (('brand_name', 'x"}{,\\'), ('payment', {'wallet': '1'}), ('contact', {'email': ''}),
                                          ('currency', 'EGP')) if rng.random() < .6}
            data = {k: v for k, v in (('flags', {'ui_v2': True}), ('settings', settings)) if rng.random() < .8}
            data = dict(rng.sample(list(data.items()), len(data)))
            text = json.dumps(data, indent=rng.choice([None, 0, 2, '\t']), separators=rng.choice([(',', ':'), (' , ', ' : ')]))
            text = rng.choice(['', ' \n']) + text + rng.choice(['', '\r\n'])
            want = wanted() if n % 3 else cce.clean(NONE)
            with self.subTest(text=text, all_none=not n % 3):
                got = json.loads(cce.edit(text.encode(), want))
                validate(got)
                self.assertEqual(cce.blocks_of(got), want)
                self.assertEqual(cce._rest(got), cce._rest(data))

    def test_a_contact_can_be_empty_or_not_set(self):
        new = json.loads(cce.edit(FILE.encode(), wanted(contact={**NONE['contact'], 'phone': ''})))
        self.assertEqual(new['settings']['contact'], {'phone': ''})
        self.assertNotIn('contact', json.loads(cce.edit(FILE.encode(), wanted(contact=NONE['contact'])))['settings'])

    def test_refused_values_name_the_field(self):
        for block, name, value, reason in (
            ('payment', 'wallet', '٠١٠ ١٢٣', 'arabic_digits'), ('payment', 'instapay', '۰۱۰', 'arabic_digits'),
            ('contact', 'phone', '٠١٠١٢٣٤٥٦٧٨', 'arabic_digits'), ('contact', 'whatsapp', '01012345678', 'bad_value'),
            ('contact', 'email', 'a@b', 'bad_value'), ('contact', 'address', '<b>x</b>', 'bad_value'),
            ('contact', 'phone', 5, 'bad_value'), ('payment', 'wallet', 'a\nb', 'bad_value'),
            ('payment', 'instapay', 'x' * 201, 'bad_value'), ('payment', 'instructions', 'x' * 1001, 'bad_value'),
            ('payment', 'wallet', '\u202e876', 'bad_value'), ('payment', 'instructions', 'a\u2067b', 'bad_value'),
            ('payment', 'instructions', 'a\rb', 'bad_value'), ('payment', 'instructions', '\ud800', 'bad_value'),
            ('payment', 'wallet', '０１０', 'bad_value'), ('contact', 'phone', '०१०१२३४५६७', 'bad_value'),   # digits of other scripts
        ):
            with self.subTest(name=name, value=value), self.assertRaises(cce.Refused) as got:
                blocks = {'payment': PAYMENT, 'contact': CONTACT}
                cce.clean({**blocks, block: {**blocks[block], name: value}})
            self.assertEqual((got.exception.reason, got.exception.field), (reason, f'{block}.{name}'))

    def test_marks_that_nobody_sees_are_refused_everywhere(self):
        """One of them inside a number can change the order in which its groups are shown."""
        for mark in '\u200e\u200f\u061c\u200b\u2060\u2063\ufeff\u00ad\u180e\u202c\u2069\u3164\ue000\x85':
            for block, name in (('payment', 'wallet'), ('payment', 'instapay'), ('payment', 'instructions'), ('contact', 'address')):
                with self.subTest(mark=ascii(mark), name=name), self.assertRaises(cce.Refused) as got:
                    blocks = {'payment': PAYMENT, 'contact': CONTACT}
                    cce.clean({**blocks, block: {**blocks[block], name: f'010 {mark}1234 5678'}})
                self.assertEqual((got.exception.reason, got.exception.field), ('bad_value', f'{block}.{name}'))
        joined = 'می\u200cخواهم \U0001f468\u200d\U0001f469'   # the two joiners turn nothing around: fine in a text, not in a number
        self.assertEqual(wanted({**PAYMENT, 'instructions': joined})['payment']['instructions'], joined)
        with self.assertRaises(cce.Refused):
            wanted({**PAYMENT, 'wallet': '010\u200c1234'})

    def test_a_file_the_app_would_refuse_is_never_edited(self):
        for text in ('', '[]', '{"settings": {"payment": {}, "payment": {}}}', '{"flags": {"nope": true}}', '{"settings": []}',
                     '\ufeff{}', '[' * 100000):
            with self.subTest(text=text[:40]), self.assertRaises(cce.Refused) as got:
                cce.edit(text.encode(), wanted())
            self.assertEqual(got.exception.reason, 'config')


class CommandTests(BaseAPITest):
    def run_it(self, action, file=FILE, env=None, **change):
        request = {'schema': cce.SCHEMA, 'request_id': 'r', 'client': 'c'}
        if action == 'set':
            request |= {'expect_sha256': cce.sha256(file.encode()), 'payment': PAYMENT, 'contact': CONTACT}
        raw = json.dumps(request | change).encode() + b'\n' + file.encode()
        out, err = io.StringIO(), io.StringIO()
        env = {'PAYMENT_INSTAPAY': '', 'PAYMENT_WALLET': '', 'PAYMENT_INSTRUCTIONS': ''} | (env or {})
        with mock.patch.object(Command, '_stdin', lambda _self: raw), mock.patch.dict(os.environ, env):
            call_command('client_config_edit', action, stdout=out, stderr=err)
        self.assertEqual(err.getvalue(), '')
        self.assertTrue(out.getvalue().isascii())
        return dict(line.split(' ', 1) for line in out.getvalue().splitlines())

    def test_show(self):
        got = self.run_it('show')
        self.assertEqual(set(got), {'BEFORE', 'RESULT'})
        self.assertEqual(got['RESULT'], 'ok - - 0')
        before = json.loads('{' + got['BEFORE'] + '}')
        self.assertEqual(before['payment'], {'instapay': 'old@instapay', 'wallet': None, 'instructions': None})
        self.assertEqual(before['contact'], NONE['contact'])
        self.assertEqual(before['sha256'], cce.sha256(FILE.encode()))

    def test_set(self):
        got = self.run_it('set')
        new = base64.b64decode(got['FILE'])
        after = json.loads('{' + got['AFTER'] + '}')
        self.assertEqual((after['payment'], after['contact']), (PAYMENT, CONTACT))
        self.assertEqual(after['sha256'], cce.sha256(new))
        self.assertEqual(got['RESULT'], 'ok - - 0')
        again = self.run_it('set', file=new.decode())
        self.assertEqual(again['RESULT'], 'unchanged - - 0')
        self.assertNotIn('FILE', again)

    def test_a_payment_value_of_the_environment_is_shown_and_can_be_taken_away(self):
        """Students see it as long as the file does not name it, so the panel must too; "" in the file hides it."""
        env, file = {'PAYMENT_WALLET': '01000000001', 'PAYMENT_INSTAPAY': 'env@instapay'}, FILE.replace(', "wallet": ""', '')
        shown = json.loads('{' + self.run_it('show', file=file, env=env)['BEFORE'] + '}')['payment']
        self.assertEqual(shown, {'instapay': 'old@instapay', 'wallet': '01000000001', 'instructions': None})   # the file wins
        same = self.run_it('set', file=file, env=env, payment=shown, contact=NONE['contact'])
        self.assertEqual(same['RESULT'], 'unchanged - - 0')
        for gone in (None, ''):
            got = self.run_it('set', file=file, env=env, payment={**shown, 'wallet': gone}, contact=NONE['contact'])
            self.assertEqual(json.loads('{' + got['AFTER'] + '}')['payment'], {**shown, 'wallet': None})
            new = base64.b64decode(got['FILE']).decode()
            self.assertEqual(json.loads(new)['settings']['payment'], {'instapay': 'old@instapay', 'wallet': ''})
            self.assertEqual(json.loads('{' + self.run_it('show', file=new, env=env)['BEFORE'] + '}')['payment'],
                             {**shown, 'wallet': None})
            validate(json.loads(new))
        none = self.run_it('set', file='{}', env=env, payment=NONE['payment'], contact=NONE['contact'])
        self.assertEqual(json.loads(base64.b64decode(none['FILE']))['settings'], {'payment': {'instapay': '', 'wallet': ''}})

    def test_an_old_value_that_would_be_refused_today_does_not_block_other_changes(self):
        env, file = {'PAYMENT_WALLET': '٠١٠ ١٢٣'}, FILE.replace(', "wallet": ""', '').replace('old@instapay', '٠١١')
        shown = json.loads('{' + self.run_it('show', file=file, env=env)['BEFORE'] + '}')['payment']
        self.assertEqual(shown, {'instapay': '٠١١', 'wallet': '٠١٠ ١٢٣', 'instructions': None})
        contact = {**NONE['contact'], 'phone': '+20 101 234 5678'}
        got = self.run_it('set', file=file, env=env, payment=shown, contact=contact)
        self.assertEqual(got['RESULT'], 'ok - - 0')
        new = json.loads(base64.b64decode(got['FILE']))['settings']
        self.assertEqual((new['payment'], new['contact']), ({'instapay': '٠١١'}, {'phone': '+20 101 234 5678'}))
        # one payment value changed: the one of the environment is not copied into the file
        got = self.run_it('set', file=file, env=env, payment={**shown, 'instapay': 'new@instapay'}, contact=NONE['contact'])
        self.assertEqual(json.loads(base64.b64decode(got['FILE']))['settings']['payment'], {'instapay': 'new@instapay'})
        # a NEW value is judged as before
        got = self.run_it('set', file=file, env=env, payment={**shown, 'wallet': '٠١٠ ٩٩٩'}, contact=NONE['contact'])
        self.assertEqual(got['RESULT'], 'refused arabic_digits payment.wallet 0')

    def test_refusals(self):
        for change, result in (({'expect_sha256': '0' * 64}, 'changed_meanwhile -'), ({'extra': 1}, 'bad_input -'),
                               ({'payment': {'wallet': '1'}}, 'bad_input -'), ({'schema': 'x'}, 'bad_input -'),
                               ({'client': 'c' * cce.MAX_SET}, 'bad_input -'),
                               ({'contact': {**CONTACT, 'phone': 'x'}}, 'bad_value contact.phone')):
            with self.subTest(result=result):
                got = self.run_it('set', **change)
                self.assertEqual(got['RESULT'], f'refused {result} 0')
                self.assertNotIn('FILE', got)
        self.assertEqual(self.run_it('show', file='{')['RESULT'], 'refused config - 0')

    def test_open_timed_exams(self):
        now = timezone.now()
        course = Factory.course()
        timed, untimed = Factory.assessment(title='Timed'), Factory.assessment(title='Untimed')
        type(timed).objects.filter(pk=timed.pk).update(time_limit=30)
        type(untimed).objects.filter(pk=untimed.pk).update(time_limit=None)
        inside, over, free = (Factory.school_student() for _ in range(3))
        for user, exam, minutes in ((inside, timed, 29), (inside, timed, 5), (over, timed, 40), (free, untimed, 1)):
            AssessmentStart.objects.create(user=user, assessment=exam, course=course, started_at=now - timedelta(minutes=minutes))
        self.assertEqual(open_timed_exams(now), 1)
        self.assertEqual(self.run_it('show')['RESULT'], 'ok - - 1')
