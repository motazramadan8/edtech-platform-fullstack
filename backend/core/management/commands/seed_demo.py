"""A complete, realistic demo academy that fills every staff and student page. LOCAL DEMOS ONLY.

    python manage.py seed_demo             # create or refresh (idempotent: run it on every demo refresh)
    python manage.py seed_demo --reset     # remove the demo data, then create it again (new ids)
    python manage.py seed_demo --remove    # remove ONLY the demo data
    python manage.py seed_demo --days 90   # length of the simulated history (default 60)
    python manage.py seed_coverage         # then: every page / tab must show data (core/seed_coverage_map.py)

Idempotent. Two layers:
  * stable rows, found again by natural key on every run and tracked in core.DemoRecord: staff (one per role, an
    Owner and a deactivated teacher), the students and their parents (by phone), courses, modules, lectures,
    PDFs, the question bank, quizzes and exams, chapters and in-video questions. A re-run never creates them twice,
    and puts the students' statuses (approved / pending / rejected / suspended) back as specified.
  * rolling activity of the demo users: orders and payment proofs, enrollments, carts, sessions and events,
    lecture progress and study days, quiz / exam attempts and grading, in-video answers, staff notes,
    notifications, weekly goals. Deleted and rebuilt on every run relative to "now" (the current hour), so charts
    always show the last weeks; with the same --seed the counts are the same.
Only rows of DemoRecord-tracked users and DemoRecord-tracked content are ever changed or deleted: real data is
never touched. Phones are in the fake 0100000xxxx range, e-mails on example.com, IPs in the documentation ranges.

Passwords are never printed. Every demo login (staff, students, parents) gets ONE demo password, taken from the
DEMO_PASSWORD environment variable, else from --password-file / DEMO_PASSWORD_FILE (the file is created with a
random password, mode 600, if it does not exist). With none of them, demo logins get no usable password.

Refuses to run with DEBUG=False or on a deployed stack (DEPLOY_CLIENT_SLUG set), and no flag overrides it
(core/dev_seed.py): this command is for local demos only. It also refuses to touch any existing account that it
did not create (a phone of its layout that belongs to a real user, student, parent or staff).
"""
import argparse
import contextlib
import io
import logging
import os
import random
import secrets
import stat
import uuid
from collections import defaultdict
from datetime import datetime, timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.models import Group
from django.contrib.contenttypes.models import ContentType
from django.core.files.base import ContentFile
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import F, ProtectedError
from django.db.models import Q as Qx
from django.utils import timezone

from core.dev_seed import refuse_in_production
from core.models import DemoRecord
from core.stored_files import delete_unused
from core.usage_guard import UsageGuard

User = get_user_model()
YOUTUBE_IDS = ['jNQXAC9IVRw', 'dQw4w9WgXcQ']  # placeholders — replace with your own lecture videos
DOC_IPS = ('192.0.2', '198.51.100', '203.0.113')  # RFC 5737 documentation ranges: never a real address


def phone(n):
    """A demo phone (0100000xxxx). Valid in Egypt: never touched when a real account holds it."""
    return f'0100000{n:04d}'


# ── Who ───────────────────────────────────────────────────────────────────────
OWNER = 'Owner'  # a superuser: the only one who sees the staff page
STAFF = [  # (phone, role, name)
    (phone(5001), OWNER, 'مالك الأكاديمية'),
    (phone(5002), 'Administrator', 'هالة منصور'),
    (phone(5003), 'Content Manager', 'طارق السيد'),
    (phone(5004), 'Teacher', 'منى عبد الرحمن'),
    (phone(5005), 'Teacher', 'كريم عادل'),
    (phone(5006), 'Student Affairs', 'ريم فؤاد'),
    (phone(5007), 'Sales', 'شريف نبيل'),
    (phone(5008), 'Teacher', 'سلمى رمضان'),  # deactivated: the staff page shows both states
]
INACTIVE_STAFF = phone(5008)
STUDENT_PLAN = [('SCHOOL', 34), ('IG', 6), ('ADULT', 6)]  # student n (1..46) has phone 0100000 5100+n
MAIN_STUDENT = phone(5101)   # the showcase student: every student page has data
MAIN_PARENT = phone(5201)    # the main student's father: the parent portal
FATHER_BASE, MOTHER_BASE = 5200, 5300
RULE_BREAKERS = (6, 37)      # students who always show rule violations (integrity report, behaviour page)

# ── Content ───────────────────────────────────────────────────────────────────
# (type, text, [(choice, correct)], difficulty)  — short answers: (type, text, model_answer, difficulty)
Q = {
    'Tenses': [
        ('MCQ', 'She ___ to school every day.', [('go', 0), ('goes', 1), ('going', 0), ('gone', 0)], 'EASY'),
        ('MCQ', 'By the time we arrived, the film ___.', [('started', 0), ('has started', 0), ('had started', 1), ('starts', 0)], 'HARD'),
        ('TRUE_FALSE', '"I have seen him yesterday" is grammatically correct.', [('True', 0), ('False', 1)], 'MEDIUM'),
        ('MCQ', 'They ___ football when it started to rain.', [('played', 0), ('were playing', 1), ('are playing', 0), ('have played', 0)], 'MEDIUM'),
        ('MULTI_SELECT', 'Choose ALL sentences in the present perfect.', [('I have finished my homework.', 1), ('She has lived here since 2019.', 1), ('We finished early.', 0), ('He is finishing now.', 0)], 'MEDIUM'),
        ('SHORT_ANSWER', 'Write one sentence in the present perfect continuous about your studies.', 'I have been studying English for three years.', 'MEDIUM'),
    ],
    'Passive Voice': [
        ('MCQ', 'The letter ___ yesterday.', [('was written', 1), ('wrote', 0), ('is written', 0), ('has wrote', 0)], 'EASY'),
        ('MCQ', 'English ___ all over the world.', [('speaks', 0), ('is spoken', 1), ('spoke', 0), ('is speaking', 0)], 'EASY'),
        ('MCQ', 'The new bridge ___ by next year.', [('will build', 0), ('will have been built', 1), ('is building', 0), ('built', 0)], 'HARD'),
        ('TRUE_FALSE', '"The cake was ate by the children" is correct.', [('True', 0), ('False', 1)], 'MEDIUM'),
        ('SHORT_ANSWER', 'Rewrite in the passive: "The teacher corrected our essays."', 'Our essays were corrected by the teacher.', 'MEDIUM'),
    ],
    'Conditionals': [
        ('MCQ', 'If it rains, we ___ at home.', [('stay', 0), ('will stay', 1), ('would stay', 0), ('stayed', 0)], 'EASY'),
        ('MCQ', 'If I ___ you, I would study harder.', [('am', 0), ('was', 0), ('were', 1), ('be', 0)], 'MEDIUM'),
        ('MCQ', 'If she had studied, she ___ the exam.', [('will pass', 0), ('would pass', 0), ('would have passed', 1), ('passed', 0)], 'HARD'),
        ('MULTI_SELECT', 'Which sentences are second conditional?', [('If I won, I would travel.', 1), ('If he knew, he would tell us.', 1), ('If you heat ice, it melts.', 0), ('If it rains, I will stay.', 0)], 'HARD'),
        ('TRUE_FALSE', '"Unless" means "if not".', [('True', 1), ('False', 0)], 'EASY'),
    ],
    'Reported Speech': [
        ('MCQ', 'He said, "I am tired." → He said that he ___ tired.', [('is', 0), ('was', 1), ('has been', 0), ('be', 0)], 'EASY'),
        ('MCQ', '"Where do you live?" she asked. → She asked me where I ___.', [('live', 0), ('lived', 1), ('do live', 0), ('did live', 0)], 'MEDIUM'),
        ('MCQ', '"I will call you tomorrow." → He said he would call me ___.', [('tomorrow', 0), ('the next day', 1), ('yesterday', 0), ('today', 0)], 'MEDIUM'),
        ('TRUE_FALSE', 'In reported questions we keep the question word order.', [('True', 0), ('False', 1)], 'HARD'),
        ('SHORT_ANSWER', 'Report this: "Don\'t open the window," the teacher said.', 'The teacher told us not to open the window.', 'HARD'),
    ],
    'Reading': [
        ('MCQ', 'Skimming a text means reading it to find ___.', [('every detail', 0), ('the general idea', 1), ('new words', 0), ('the author', 0)], 'EASY'),
        ('MCQ', 'Scanning is the best strategy to find ___.', [('a specific date', 1), ('the main idea', 0), ('the tone', 0), ('the title', 0)], 'EASY'),
        ('TRUE_FALSE', 'Context clues can help you guess the meaning of new words.', [('True', 1), ('False', 0)], 'EASY'),
        ('MCQ', 'The word "however" usually signals ___.', [('an example', 0), ('a contrast', 1), ('a result', 0), ('a list', 0)], 'MEDIUM'),
        ('MULTI_SELECT', 'Select ALL linking words that show a result.', [('therefore', 1), ('as a result', 1), ('although', 0), ('moreover', 0)], 'HARD'),
    ],
    'Vocabulary': [
        ('MCQ', 'Choose the correct collocation: ___ a decision.', [('do', 0), ('make', 1), ('take part', 0), ('have', 0)], 'EASY'),
        ('MCQ', 'The opposite of "generous" is ___.', [('kind', 0), ('mean', 1), ('rich', 0), ('brave', 0)], 'MEDIUM'),
        ('MCQ', 'She ___ attention to every detail.', [('makes', 0), ('pays', 1), ('gives', 0), ('takes', 0)], 'MEDIUM'),
        ('TRUE_FALSE', '"Heavy rain" is a correct collocation.', [('True', 1), ('False', 0)], 'EASY'),
        ('MCQ', 'A person who designs buildings is an ___.', [('engineer', 0), ('architect', 1), ('author', 0), ('artist', 0)], 'EASY'),
    ],
    'Writing': [
        ('MCQ', 'A good essay paragraph starts with a ___.', [('topic sentence', 1), ('conclusion', 0), ('quotation', 0), ('question', 0)], 'EASY'),
        ('SHORT_ANSWER', 'Write a short paragraph (4–5 sentences) about the importance of reading.', 'Reading widens our knowledge and improves vocabulary…', 'HARD'),
        ('SHORT_ANSWER', 'Write an email to a friend inviting them to your birthday party.', 'Dear Ali, I am having a party on Friday…', 'MEDIUM'),
    ],
}
TOPIC_AR = {'Tenses': 'الأزمنة', 'Passive Voice': 'المبني للمجهول', 'Conditionals': 'الجمل الشرطية',
            'Reported Speech': 'الكلام المنقول', 'Reading': 'القراءة', 'Vocabulary': 'المفردات', 'Writing': 'الكتابة'}
SHORT_ANSWERS = {  # (good, weak) student answers per short-answer prompt prefix
    'Write one sentence': ('I have been studying English since I was ten.', 'I study English since three years.'),
    'Rewrite in the passive': ('Our essays were corrected by the teacher.', 'Our essays was correct by teacher.'),
    'Report this': ('The teacher told us not to open the window.', 'The teacher said don\'t open the window.'),
    'Write a short paragraph': ('Reading is important because it improves our vocabulary and imagination. When we read, '
                                'we learn about other cultures. It also helps us write better essays.',
                                'Reading is good. I like reading. It is important.'),
    'Write an email': ('Dear Omar, I hope you are well. I am having a birthday party next Friday at 7 pm and I would love '
                       'you to come. Best wishes, Ahmed', 'hi omar come to my party friday'),
}
FEEDBACK = {
    'good': ['Excellent — accurate grammar and clear meaning.', 'Very good work, keep it up!', 'ممتاز، استمر على هذا المستوى.'],
    'mid': ['Good idea, but check the verb form.', 'Nice try — watch your tenses.', 'جيد، راجع تصريف الفعل.'],
    'weak': ['Please revise this lesson and try again.', 'The structure is not correct — see the PDF notes.',
             'يحتاج مراجعة القاعدة مرة أخرى.'],
}

COURSES = [
    {
        'title': 'Grammar Mastery — الصف الثالث الثانوي', 'price': '450', 'audience_grade': '3',
        'description': 'كل قواعد منهج الثالث الثانوي مع تدريبات على نظام الامتحان الجديد.',
        'modules': [
            ('الأزمنة — Tenses', 'Tenses', [('Present tenses', ['Present simple vs continuous', 'Present perfect & perfect continuous']),
                                             ('Past tenses', ['Past simple vs continuous', 'Past perfect'])], True),
            ('المبني للمجهول — Passive Voice', 'Passive Voice', ['Passive: present & past', 'Passive with modals & future'], True),
            ('الجمل الشرطية — Conditionals', 'Conditionals', ['Zero & first conditional', 'Second & third conditional'], False),
            ('الكلام المنقول — Reported Speech', 'Reported Speech', ['Reported statements', 'Reported questions & orders'], True),
        ],
        'final_exam': ('Final Grammar Exam — امتحان القواعد الشامل', ['Tenses', 'Passive Voice', 'Conditionals', 'Reported Speech']),
    },
    {
        'title': 'Reading & Writing Skills — مهارات القراءة والكتابة', 'price': '300', 'audience_grade': None,
        'description': 'استراتيجيات القراءة السريعة والمفردات وكتابة المقال والرسائل.',
        'modules': [
            ('Reading strategies', 'Reading', ['Skimming & scanning', 'Context clues', 'Linking words'], True),
            ('Vocabulary & collocations', 'Vocabulary', ['Common collocations', 'Word families'], False),
            ('Essay & email writing', 'Writing', ['Paragraph structure', 'Writing emails'], True),
        ],
        'final_exam': ('Writing Exam — امتحان الكتابة', ['Writing']),
    },
    {
        'title': 'English Foundations — كورس مجاني للمبتدئين', 'price': '0', 'audience_grade': None,
        'description': 'كورس تأسيسي مجاني يغطي الأساسيات.',
        'modules': [('Basics', 'Vocabulary', ['Alphabet & pronunciation', 'Everyday words', 'Simple sentences'], False)],
        'final_exam': None,
    },
    {
        'title': 'Exam Revision Camp — مراجعة ليلة الامتحان', 'price': '250', 'audience_grade': None,
        'description': 'مراجعة مكثفة لأهم القواعد ونماذج الامتحانات قبل الامتحان النهائي.',
        'modules': [('Revision sessions — حصص المراجعة', 'Tenses', ['Tenses in one hour', 'Passive & conditionals review'], True)],
        'final_exam': None,
    },
    {
        'title': 'Speaking Club — نادي المحادثة', 'price': '200', 'audience_grade': None,
        'description': 'جلسات محادثة أسبوعية لتحسين الطلاقة والنطق.',
        'modules': [('Everyday conversations — محادثات يومية', 'Vocabulary', ['Introducing yourself', 'At the airport'], False)],
        'final_exam': None,
    },
]
CHAPTERS = (('مقدمة — Introduction', 0.0), ('الشرح — Explanation', 0.35), ('تدريب — Practice', 0.7))

FIRST_M = ['أحمد', 'محمد', 'عمر', 'يوسف', 'كريم', 'مصطفى', 'زياد', 'آدم', 'حسن', 'علي', 'مالك', 'سيف', 'خالد', 'ياسين']
FIRST_F = ['مريم', 'سارة', 'نور', 'فاطمة', 'جنى', 'ملك', 'هنا', 'ليلى', 'رنا', 'سلمى', 'آية', 'ندى', 'حبيبة', 'دينا']
LAST = ['حسن', 'إبراهيم', 'عبدالله', 'السيد', 'محمود', 'منصور', 'الشريف', 'سالم', 'فؤاد', 'رمضان', 'عادل', 'نبيل']
SCHOOLS = ['مدرسة النيل الثانوية', 'مدرسة الأورمان الثانوية', 'مدرسة السعيدية', 'مدرسة الإسكندرية الثانوية', 'مدرسة المعادي']
PERSONAS = [  # name, share, skill, daily activity probability, activity window (fraction of the period)
    ('star', 0.18, 0.92, 0.75, (0.0, 1.0)),
    ('steady', 0.34, 0.74, 0.45, (0.0, 1.0)),
    ('struggling', 0.20, 0.42, 0.35, (0.0, 1.0)),
    ('dropped', 0.12, 0.60, 0.50, (0.0, 0.45)),
    ('new', 0.10, 0.70, 0.60, (0.85, 1.0)),
    ('rule_breaker', 0.06, 0.55, 0.55, (0.0, 1.0)),
]
HOURS = [8, 9, 10, 14, 15, 16, 16, 17, 17, 18, 19, 19, 20, 20, 21, 21, 21, 22, 22, 23]  # evening-heavy
UAS = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) Safari/605.1',
       'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile']


def png_bytes():
    from PIL import Image
    buf = io.BytesIO()
    Image.new('RGB', (8, 8), (40, 90, 160)).save(buf, format='PNG')
    return buf.getvalue()


PDF = (b'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj '
       b'3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')


def student_status(track, i, count):
    """Every status at least once: pending (each track), rejected and suspended (school track); the rest approved."""
    if track == 'SCHOOL' and i == 0:
        return 'approved'  # the main student
    if i in (count - 1, count - 2) and track == 'SCHOOL':
        return 'pending'
    if i == count - 1:
        return 'pending'
    if i == count - 3 and track == 'SCHOOL':
        return 'rejected'
    if i == count - 4 and track == 'SCHOOL':
        return 'suspended'
    return 'approved'


@contextlib.contextmanager
def _features_on(module, keys):
    """The signed-feature check answers `keys` inside the block (the seed submits exam answers through the real
    speaking hooks, which exist only while `ai_speaking` is on); restored on exit, whatever happens."""
    original = module.enabled_features
    module.enabled_features = lambda: keys
    try:
        yield
    finally:
        module.enabled_features = original


def demo_ids(model):
    return set(DemoRecord.objects.filter(content_type=ContentType.objects.get_for_model(model))
               .values_list('object_id', flat=True))


def demo_user_ids():
    return demo_ids(User)

# AI speaking demo (seed_speaking): one SPEAKING question in its own exam course; results in the reviewer's own shape
# (scores 0-100), normalised by speaking.services.normalize_result like a real answer.
SPEAKING_COURSE = {
    'title': 'Speaking Lab — معمل النطق', 'exam': 'Speaking Practice Exam — اختبار النطق',
    'description': 'اقرأ الجملة بصوت عالٍ وسجّلها، ويراجع الذكاء الاصطناعي نطقك وطلاقتك واكتمال القراءة.',
}
SPEAKING_Q = {
    'text': 'Read the sentence aloud: practising English every day makes you a more confident speaker.',
    'config': {'reference_text': 'Practising English every day makes you a more confident speaker.', 'language': 'en-US',
               'max_recording_seconds': 30, 'max_attempts': 3,
               'criteria_points': {'accuracy': 4, 'fluency': 3, 'completeness': 3}},
}
SPEAKING_GUIDE = {   # words: Practising 0 … day 3, makes 4, you 5 … confident 8, speaker. 9
    'marks': [{'after': 3, 'mark': 'short_pause'}, {'after': 4, 'mark': 'link'}, {'after': 9, 'mark': 'end'}],
    'notes': [{'index': 8, 'hint': 'KON-fi-dent', 'ipa': 'ˈkɒn.fɪ.dənt', 'syllables': ['con', 'fi', 'dent'], 'stress': 0}],
    'count_in_fluency': False,
}
# The same exam carries one question per language so every language state shows (en-US above, then these).
SPEAKING_EXTRA_Q = [
    {'text': 'Read aloud (British English): the weather in London is rather changeable today.',
     'config': {'reference_text': 'The weather in London is rather changeable today.', 'language': 'en-GB',
                'max_recording_seconds': 20, 'max_attempts': 2,
                'criteria_points': {'accuracy': 4, 'fluency': 3, 'completeness': 3}}},
    {'text': 'Lisez à voix haute : je voudrais un café et un croissant, s\'il vous plaît.',
     'config': {'reference_text': 'Je voudrais un café et un croissant, s\'il vous plaît.', 'language': 'fr-FR',
                'max_recording_seconds': 20, 'max_attempts': 2,
                'criteria_points': {'accuracy': 4, 'fluency': 3, 'completeness': 3}}},
]
def _said(pauses):
    """The service's `rhythm` (speaking/pauses.py): the silence after each word, as given or a short one."""
    last = len(SPEAKING_Q['config']['reference_text'].split()) - 1
    return {'rhythm_version': 1, 'rhythm': [
        {'index': i, 'pause_ms': None if i == last else pauses.get(i, 40)} for i in range(last + 1)]}


SPEAKING_RESULTS = {
    'good': {'scores': {'accuracy': 92, 'fluency': 85, 'completeness': 100, 'overall': 92},
             'transcript': 'Practising English every day makes you a more confident speaker.',
             'evaluation': 'أداء ممتاز: نطق واضح وطلاقة جيدة. حافظ على نفس الإيقاع.',
             'word_errors': [{'word': 'confident', 'type': 'mispronunciation',
                              'explanation': 'الضغط يكون على أول مقطع: CON-fi-dent.'}],
             'billed_seconds': 12, **_said({3: 420, 4: 60})},
    'fair': {'scores': {'accuracy': 78, 'fluency': 60, 'completeness': 90, 'overall': 76},
             'transcript': 'Practising English every day makes you more confident speaker.',
             'evaluation': 'نطق جيد لكن تخطّيت كلمة وتحتاج لتقليل التوقف بين الكلمات.',
             'word_errors': [{'word': 'a', 'type': 'omission',
                              'explanation': 'الكلمة دي ناقصة، قولها قبل more.'},
                             {'word': 'speaker', 'type': 'mispronunciation',
                              'explanation': 'اطّول صوت الـ ea وخلّي الضغط على أول مقطع.'}],
             'billed_seconds': 12, **_said({3: 90, 4: 520})},
    'weak': {'scores': {'accuracy': 45, 'fluency': 40, 'completeness': 70, 'overall': 52},
             'transcript': 'Practicing English every day make you more confidence speaker.',
             'evaluation': 'يحتاج إلى مزيد من التدريب على نطق الكلمات الطويلة وإكمال الجملة كاملة.',
             'word_errors': [{'word': 'makes', 'type': 'mispronunciation',
                              'explanation': 'انطق الـ s في آخر الكلمة بوضوح.'},
                             {'word': 'a', 'type': 'omission',
                              'explanation': 'الكلمة دي ناقصة، قولها قبل more.'},
                             {'word': 'confident', 'type': 'mispronunciation',
                              'explanation': 'الكلمة بتخلص بـ dent مش dence.'}],
             'billed_seconds': 17, **_said({3: 300, 4: 450})},
}


def _with_indexes(results):
    """word_errors[].index is the 0-based position among the reference's whitespace-separated words (what the student
    app marks by): worked out from the reference text, never typed by hand."""
    words = [w.strip('.,;:!?"\'').lower() for w in SPEAKING_Q['config']['reference_text'].split()]
    for result in results.values():
        for err in result['word_errors']:
            err['index'] = words.index(err['word'].lower())
    return results


_with_indexes(SPEAKING_RESULTS)


class Command(BaseCommand):
    help = 'Create or refresh (idempotent), or --remove, a complete demo academy for LOCAL demos.'

    def add_arguments(self, parser):
        parser.add_argument('--remove', action='store_true', help='Delete only the demo data.')
        parser.add_argument('--reset', action='store_true', help='Remove the demo data, then seed again.')
        parser.add_argument('--days', type=int, default=60, help='Days of simulated history (14-365, default 60).')
        parser.add_argument('--seed', type=int, default=2026, help='Random seed (same seed = same data).')
        parser.add_argument('--password-file', default='',
                            help='File holding the demo password (created, mode 600, if missing). '
                                 'DEMO_PASSWORD in the environment wins; DEMO_PASSWORD_FILE is the default.')
        parser.add_argument('--now', default='', help=argparse.SUPPRESS)  # ISO time used as "now" (tests)

    # ── entry ────────────────────────────────────────────────────────────────
    def handle(self, *args, **o):
        refuse_in_production('seed_demo')
        if not o['remove']:
            self.preflight_phones(reset=o['reset'])   # before any write, --reset's removal included
        if o['remove'] or o['reset']:
            self.remove()
            if o['remove']:
                return
        self.now = (datetime.fromisoformat(o['now']) if o['now']
                    else timezone.now().replace(minute=0, second=0, microsecond=0))
        if timezone.is_naive(self.now):
            self.now = timezone.make_aware(self.now)
        self.seed = o['seed']
        self.days = max(14, min(o['days'], 365))
        self.start = self.now - timedelta(days=self.days)
        self.png = png_bytes()
        self.password, self.password_source = self.resolve_password(
            o['password_file'], warn=lambda m: self.stderr.write(self.style.WARNING(m)))
        self.stats = defaultdict(int)
        call_command('seed_choices', verbosity=0, stdout=io.StringIO())
        call_command('setup_roles', verbosity=0, stdout=io.StringIO())
        quiet = logging.getLogger('courses.grading')  # "exam submit without a server start record" per attempt
        level, quiet.level = quiet.level, logging.ERROR
        try:
            self.build()
        finally:
            quiet.setLevel(level)
        self.report()

    def build(self):
        from core.feature_entitlements import is_feature_enabled
        from vstream.client import demo_mode
        # asked before any transaction: a first flags check inside one cannot record the file version on SQLite
        self.vstream_playable = demo_mode() and is_feature_enabled('vstream_video')
        self.rng = random.Random(self.seed)  # content: draws only when a row is created
        with transaction.atomic():
            self.seed_staff()
            self.seed_content()
            self.rng = random.Random(self.seed)  # students: the same draws on every run (names, personas, dates)
            self.seed_students()
            self.prune()
            self.apply_password()
        self.rng = random.Random(self.seed + 1)  # rolling layer: the same sequence on every run
        self.clear_activity()
        with transaction.atomic():
            self.seed_commerce()
        self.simulate_activity()  # many rows: one transaction per student keeps memory low
        with transaction.atomic():
            self.seed_today()
            self.seed_showcase()
            self.seed_speaking()
            self.seed_vstream()
            self.seed_devices()
            self.seed_staff_activity()

    # ── registry ─────────────────────────────────────────────────────────────
    def track(self, obj):
        DemoRecord.objects.get_or_create(content_type=ContentType.objects.get_for_model(type(obj)), object_id=obj.pk)
        return obj

    @staticmethod
    def tracked(model, **lookup):
        """The demo row of `model` matching `lookup` (DemoRecord-tracked rows only), or None."""
        return model.objects.filter(pk__in=demo_ids(model), **lookup).order_by('pk').first()

    def remove(self, defer_files=False):
        """Delete the registered demo rows. With defer_files the stored files are not deleted here: the caller
        gets the list back and deletes them once its own transaction has committed (core purge_uat_demo)."""
        from courses.models import (
            Assessment, ContentPlacement, Course, CourseModule, Document, Lecture, Question, QuestionTopic,
        )
        ids = defaultdict(set)
        for ct_id, oid in DemoRecord.objects.values_list('content_type_id', 'object_id'):
            ids[ContentType.objects.get_for_id(ct_id).model_class()].add(oid)
        if not ids:
            self.remove_vstream()
            self.stdout.write('No demo data found.')
            return []
        users = User.objects.filter(pk__in=ids[User])
        storage_files = self._user_files(users)
        registry = {(model._meta.label_lower, pk) for model, pks in ids.items() if model for pk in pks}
        with transaction.atomic(), UsageGuard(registry, set(ids[User])) as guard:
            self.remove_vstream()
            of_deleted_accounts = self._usage_of_deleted_accounts(ids)   # before the demo users go: then all look alike
            n_users = users.count()
            users.delete()  # cascades: profiles, attempts, sessions, events, progress, orders, enrollments, notes
            kept = self._content_in_real_use(ids, of_deleted_accounts)
            for model, pks in kept.items():
                ids[model] -= pks
            storage_files += [d.file for d in Document.objects.filter(pk__in=ids[Document]) if d.file]
            ContentPlacement.objects.filter(
                Qx(course_id__in=ids[Course]) | Qx(parent_module_id__in=ids[CourseModule])
                | Qx(module_id__in=ids[CourseModule]) | Qx(lecture_id__in=ids[Lecture])
                | Qx(document_id__in=ids[Document]) | Qx(assessment_id__in=ids[Assessment])).delete()
            blocked = []
            # lectures (and their chapters / in-video questions) before the questions those reference
            from devices.models import DeviceLimitSettings
            from speaking.models import SpeakingSettings
            for model in (Assessment, Lecture, Document, CourseModule, Question, QuestionTopic, Course, SpeakingSettings,
                          DeviceLimitSettings):
                try:
                    model.objects.filter(pk__in=ids[model]).delete()
                except ProtectedError:   # one row in use must not keep all the others: row by row, only it stays
                    for row in model.objects.filter(pk__in=ids[model]):
                        try:
                            row.delete()
                        except ProtectedError as exc:
                            blocked.append(f'{model.__name__} {row.pk}: {exc.args[0]}')
            # the registry forgets only rows that are gone; kept rows stay demo rows (a later --remove retries)
            for ct_id in set(DemoRecord.objects.values_list('content_type_id', flat=True)):
                model = ContentType.objects.get_for_id(ct_id).model_class()
                records = DemoRecord.objects.filter(content_type_id=ct_id)
                if model is not None:
                    records = records.exclude(object_id__in=model.objects.values('pk'))
                records.delete()
            self.lost_usage = guard.lost()
            if self.lost_usage and not defer_files:   # (purge_uat_demo reports it with its own code, and rolls back)
                raise CommandError('Refused, nothing was removed: usage of real people would be lost: '
                                   + ', '.join(f'{label}:{pk}' for label, pk in sorted(self.lost_usage)))
        if kept[Course]:
            titles = ', '.join(Course.objects.filter(pk__in=kept[Course]).values_list('title', flat=True))
            self.stdout.write(self.style.WARNING(f'Kept demo courses that real users use (enrolled, in progress, '
                                                 f'in a cart, an order or an exam): {titles}. Their content stays too.'))
        if defer_files:
            return storage_files
        self._delete_files(storage_files)
        self.stdout.write(self.style.SUCCESS(f'Removed demo data ({n_users} users and their activity, '
                                             f'{len(ids[Course])} courses, {len(ids[Question])} questions).'))
        for b in blocked:
            self.stdout.write(self.style.WARNING(f'Kept (used by real data): {b}'))

    @staticmethod
    def _usage_of_deleted_accounts(ids):
        """{model: pks} of demo content named by usage whose user is empty: a real account that was deleted since. Such
        rows outlive their user (openings, watch beats, video grants) and must keep saying what was watched."""
        from courses.models import Course, Lecture, LectureOpening, WatchBeat
        from vstream.models import VStreamPlaybackGrant
        found = defaultdict(set)
        for item, model, path in ((Course, LectureOpening, 'course_id'), (Course, WatchBeat, 'course_id'),
                                  (Lecture, LectureOpening, 'lecture_id'), (Lecture, WatchBeat, 'lecture_id'),
                                  (Lecture, VStreamPlaybackGrant, 'lecture_id')):
            found[item] |= set(model.objects.filter(user__isnull=True, **{f'{path}__in': ids[item]})
                               .values_list(path, flat=True))
        return found

    @staticmethod
    def _content_in_real_use(ids, of_deleted_accounts=None):
        """{model: pks} of demo content to keep: every demo course a remaining (real) user is enrolled in, has
        progress, an exam start or attempt, a speaking recording, an in-video answer or a cart item on, or has ordered
        (any order status: a pending order could not be approved without its course, a paid or cancelled one is sales
        history), with everything placed in it and the questions it uses; and any
        demo unit, lecture, document or assessment placed in a real (non-demo) course or unit, with what it holds; and any
        demo question that a real exam or a real lecture asks; and any demo lecture, exam or question that a real person
        used, in whatever course (their progress, starts, answers and viewing would go with it), also one whose account was
        deleted since (`of_deleted_accounts`)."""
        from courses.models import (
            Assessment, AssessmentAttempt, AssessmentQuestion, AssessmentStart, ContentPlacement, Course, CourseModule,
            Document, Lecture, LectureOpening, LectureProgress, Question, QuestionTopic, WatchBeat,
        )
        from interactive.models import CheckpointAttempt, LectureCheckpoint
        from payments.models import CartItem, Enrollment, OrderItem
        from speaking.models import MinutesRefusal, SpeakingAttempt
        from vstream.models import VStreamPlaybackGrant
        kept = defaultdict(set, {model: set(pks) for model, pks in (of_deleted_accounts or {}).items()})

        def used(item, model, path, **where):   # the demo users are gone by now: a row with a user is a real person's
            kept[item] |= set(model.objects.filter(**{f'{path}__in': ids[item]}, **where).values_list(path, flat=True))
        for model in (Enrollment, LectureProgress, AssessmentStart, AssessmentAttempt, SpeakingAttempt, CheckpointAttempt,
                      CartItem, OrderItem):
            used(Course, model, 'course_id')
        for model in (LectureOpening, WatchBeat):   # without a user: of_deleted_accounts
            used(Course, model, 'course_id', user__isnull=False)
            used(Lecture, model, 'lecture_id', user__isnull=False)
        # usage is never deleted: an item a real person used stays, whatever course it was used in, also when it is
        # placed nowhere any more
        used(Lecture, VStreamPlaybackGrant, 'lecture_id', user__isnull=False)
        used(Lecture, LectureProgress, 'lecture_id')
        used(Lecture, CheckpointAttempt, 'checkpoint__lecture_id')
        for model in (AssessmentStart, AssessmentAttempt, SpeakingAttempt, MinutesRefusal):
            used(Assessment, model, 'assessment_id')
        for model in (SpeakingAttempt, MinutesRefusal):
            used(Question, model, 'question_id')
        # a question a real person answered, also when it was taken out of the exam since: the attempt names it by its id
        # only, and the results read its topic from the question
        for answers in AssessmentAttempt.objects.values_list('answers', flat=True).iterator():
            kept[Question] |= ids[Question] & {r.get('id') for r in answers or [] if isinstance(r, dict)
                                               and isinstance(r.get('id'), int)}
        # demo content placed (by staff) straight in a real course or a real unit stays too, with what it holds
        demo_item = (Qx(module_id__in=ids[CourseModule]) | Qx(lecture_id__in=ids[Lecture])
                     | Qx(document_id__in=ids[Document]) | Qx(assessment_id__in=ids[Assessment]))
        in_real = (ContentPlacement.objects.filter(demo_item)
                   .exclude(course_id__in=ids[Course]).exclude(parent_module_id__in=ids[CourseModule]))
        placements = list(ContentPlacement.objects.filter(course_id__in=kept[Course])) + list(in_real)
        while placements:   # units nest: walk them down
            units = {p.module_id for p in placements if p.module_id}
            kept[CourseModule] |= units
            kept[Lecture] |= {p.lecture_id for p in placements if p.lecture_id}
            kept[Document] |= {p.document_id for p in placements if p.document_id}
            kept[Assessment] |= {p.assessment_id for p in placements if p.assessment_id}
            placements = list(ContentPlacement.objects.filter(parent_module_id__in=units)) if units else []
        kept[Question] |= set(AssessmentQuestion.objects.filter(assessment_id__in=kept[Assessment])
                              .values_list('question_id', flat=True))
        kept[Question] |= set(LectureCheckpoint.objects.filter(lecture_id__in=kept[Lecture])
                              .values_list('question_id', flat=True))
        # a demo question that staff put in a real exam or a real lecture stays, and only it
        kept[Question] |= set(AssessmentQuestion.objects.filter(question_id__in=ids[Question])
                              .exclude(assessment_id__in=ids[Assessment]).values_list('question_id', flat=True))
        kept[Question] |= set(LectureCheckpoint.objects.filter(question_id__in=ids[Question])
                              .exclude(lecture_id__in=ids[Lecture]).values_list('question_id', flat=True))
        kept[QuestionTopic] |= set(Question.objects.filter(pk__in=kept[Question], topic__isnull=False)
                                   .values_list('topic_id', flat=True))
        return kept

    @staticmethod
    def _user_files(users):
        from payments.models import Order
        files = []
        for u in users.select_related('student_profile', 'ig_student_profile'):
            for prof in (getattr(u, 'student_profile', None), getattr(u, 'ig_student_profile', None)):
                if prof is not None:
                    files += [f for f in (prof.birth_certificate, prof.national_id_card) if f]
        files += [o.payment_proof for o in Order.objects.filter(user__in=users).exclude(payment_proof='')]
        return files

    @staticmethod
    def _delete_files(files):
        delete_unused((f.storage, f.name) for f in files)

    # ── passwords (never printed) ────────────────────────────────────────────
    @staticmethod
    def resolve_password(path, warn=None):
        pw = os.environ.get('DEMO_PASSWORD', '').strip()
        if pw:
            return pw, 'DEMO_PASSWORD'
        path = path or os.environ.get('DEMO_PASSWORD_FILE', '')
        if not path:
            return None, ''
        if os.path.exists(path):
            mode = stat.S_IMODE(os.stat(path).st_mode)
            if mode & 0o077 and warn is not None:
                warn(f'{path} is readable by others (mode {mode:o}); run: chmod 600 {path}')
            with open(path) as f:
                pw = f.read().strip()
            if not pw:
                raise CommandError(f'{path} is empty.')
            return pw, path
        pw = 'Dm-' + secrets.token_urlsafe(12)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as f:
            f.write(pw + '\n')
        return pw, f'{path} (created)'

    def apply_password(self):
        """All demo logins share one hash: one hash computation, and a re-run with the same password changes nothing."""
        logins = User.objects.filter(pk__in=demo_user_ids())
        if self.password is None:
            for u in logins.exclude(password__startswith='!'):
                u.set_unusable_password()
                u.save(update_fields=['password'])
            return
        usable = logins.exclude(password__startswith='!').order_by('pk').first()
        shared = usable.password if usable and check_password(self.password, usable.password) \
            else make_password(self.password)
        logins.exclude(password=shared).update(password=shared)

    # ── staff ────────────────────────────────────────────────────────────────
    @staticmethod
    def _refuse_real(ph):
        """0100000xxxx is a valid Egyptian number: a real account may hold a phone of this layout. Never touch it."""
        if User.objects.filter(phone_number=ph).exclude(pk__in=demo_user_ids()).exists():
            raise CommandError(f'{ph} belongs to a real (non-demo) account: refusing to touch it. Nothing was '
                               'changed; free that phone or run on another database.')

    @classmethod
    def preflight_phones(cls, reset=False):
        """Refuse before writing anything (a --reset removal, the lookups) when a phone the seed would create belongs
        to a real account. The per-account checks below stay: they also cover a database that changes meanwhile."""
        # --reset removes every demo user first, so every school student (and its parents) is created again
        demo_phones = set() if reset else set(
            User.objects.filter(pk__in=demo_user_ids()).values_list('phone_number', flat=True))
        planned = [ph for ph, _r, _n in STAFF]
        n = 0
        for track, count in STUDENT_PLAN:
            for _ in range(count):
                n += 1
                planned.append(phone(5100 + n))
                if track == 'SCHOOL' and phone(5100 + n) not in demo_phones:   # parents are linked on creation only
                    planned += [phone(FATHER_BASE + n), phone(MOTHER_BASE + n)]
        real = (User.objects.filter(phone_number__in=planned).exclude(pk__in=demo_user_ids())
                .order_by('phone_number').values_list('phone_number', flat=True).first())
        if real:
            cls._refuse_real(real)

    def _demo_user(self, ph, **create):
        user = self.tracked(User, phone_number=ph)
        if user is None:
            self._refuse_real(ph)
            user = self.track(User.objects.create_user(ph, None, **create))
        return user

    def seed_staff(self):
        self.staff = defaultdict(list)
        for ph, role, name in STAFF:
            user = self._demo_user(ph, user_type='ADMIN', is_staff=True)
            User.objects.filter(pk=user.pk).update(
                user_type='ADMIN', is_staff=True, is_superuser=(role == OWNER), is_active=(ph != INACTIVE_STAFF),
                full_name=f'{name} (تجريبي)')
            user.refresh_from_db()
            user.groups.set([] if role == OWNER else [Group.objects.get(name=role)])
            self.staff[role].append(user)
        self.admin = self.staff['Administrator'][0]
        self.teachers = [u for u in self.staff['Teacher'] if u.phone_number != INACTIVE_STAFF]
        self.author = self.staff['Content Manager'][0]

    # ── content ──────────────────────────────────────────────────────────────
    def seed_content(self):
        from courses.models import Course, Question, QuestionChoice, QuestionTopic
        self.bank = {}
        for topic_name, items in Q.items():
            topic = QuestionTopic.objects.filter(name=topic_name).first()
            if topic is None:
                topic = self.track(QuestionTopic.objects.create(name=topic_name, name_ar=TOPIC_AR.get(topic_name, '')))
            qs = []
            for item in items:
                qtype, text = item[0], item[1]
                q = self.tracked(Question, text=text, topic=topic)
                if q is None:
                    q = self.track(Question.objects.create(question_type=qtype, text=text, topic=topic,
                                                           difficulty=item[-1], created_by=self.rng.choice(self.teachers)))
                    if qtype != 'SHORT_ANSWER':
                        for order, (ctext, correct) in enumerate(item[2]):
                            QuestionChoice.objects.create(question=q, text=ctext, is_correct=bool(correct), order=order)
                qs.append(q)
            self.bank[topic_name] = qs
        self.courses, self.syllabus = [], {}
        for ci, spec in enumerate(COURSES):
            course = self.tracked(Course, title=spec['title']) or self._build_course(ci, spec)
            self.courses.append(course)
            self.syllabus[course.pk] = self._items(course=course)
            self._ensure_interactive(course, spec)
        self._exam_rules()

    def _build_course(self, ci, spec):
        from courses.models import (
            Assessment, AssessmentQuestion, ContentPlacement, Course, CourseAudience, CourseModule, Document, Lecture,
        )
        from settings_app.models import EducationSystem, EnglishLevel
        author = self.author
        system = EducationSystem.objects.order_by('id').first()
        level = EnglishLevel.objects.order_by('id').first()

        def quiz(title, questions, kind='QUIZ', time_limit=15):
            a = self.track(Assessment.objects.create(title=title, assessment_type=kind, time_limit=time_limit,
                                                     reveal_answers='AFTER_SUBMIT', created_by=author))
            for order, q in enumerate(questions):
                marks = Decimal('2') if q.question_type == 'SHORT_ANSWER' else Decimal('1')
                if kind == 'EXAM' and q.question_type == 'SHORT_ANSWER' and q.topic.name == 'Writing':
                    marks = Decimal('5')
                AssessmentQuestion.objects.create(assessment=a, question=q, order=order, marks=marks)
            return a

        def lecture(title, minutes):
            vid = self.rng.choice(YOUTUBE_IDS)
            return self.track(Lecture.objects.create(
                title=title, description=f'شرح {title} مع أمثلة وتدريبات.', video_source='EXTERNAL',
                video_provider='YOUTUBE', external_video_id=vid, video_url=f'https://www.youtube.com/watch?v={vid}',
                duration=minutes, duration_seconds=minutes * 60, created_by=self.rng.choice(self.teachers)))

        def place(entity, *, course=None, parent=None, order=0):
            kind = type(entity).__name__.lower().replace('coursemodule', 'module')
            return ContentPlacement.objects.create(course=course, parent_module=parent, order=order,
                                                   created_by=author, **{kind: entity})

        course = self.track(Course.objects.create(
            title=spec['title'], description=spec['description'], price=Decimal(spec['price']),
            is_for_all_systems=spec['audience_grade'] is None, english_level=level, order=ci, created_by=author))
        if spec['audience_grade']:
            CourseAudience.objects.create(course=course, education_system=system, academic_grade=spec['audience_grade'])
        for mi, (mtitle, topic_name, children, has_pdf) in enumerate(spec['modules']):
            mod = self.track(CourseModule.objects.create(title=mtitle, description=f'وحدة {mtitle}', created_by=author))
            place(mod, course=course, order=mi)
            order = 0
            for child in children:
                if isinstance(child, tuple):  # nested sub-module
                    sub = self.track(CourseModule.objects.create(title=child[0], created_by=author))
                    place(sub, parent=mod, order=order)
                    order += 1
                    for li, ltitle in enumerate(child[1]):
                        place(lecture(ltitle, self.rng.randint(12, 35)), parent=sub, order=li)
                else:
                    place(lecture(child, self.rng.randint(10, 30)), parent=mod, order=order)
                    order += 1
            if has_pdf:
                doc = Document(title=f'ملخص {mtitle} (PDF)', description='ملخص القواعد مع تمارين.', created_by=author,
                               content_type='application/pdf', file_size=len(PDF))
                doc.file.save(f'demo_{uuid.uuid4().hex[:8]}.pdf', ContentFile(PDF), save=False)
                doc.save()
                self.track(doc)
                place(doc, parent=mod, order=order)
                order += 1
            pool = [q for q in self.bank[topic_name] if not (q.question_type == 'SHORT_ANSWER' and topic_name == 'Writing')]
            place(quiz(f'Quiz: {mtitle}', pool[:6]), parent=mod, order=order)
        if spec['final_exam']:
            title, topics = spec['final_exam']
            questions = []
            for tname in topics:
                picks = self.bank[tname]
                questions += picks if tname == 'Writing' else self.rng.sample(picks, min(3, len(picks)))
            place(quiz(title, questions, kind='EXAM', time_limit=60), course=course, order=len(spec['modules']))
        return course

    @staticmethod
    def _items(*, course=None, module_id=None):
        """A course's (or a module's) syllabus in order: [('lecture' | 'document' | 'quiz', obj)]."""
        from courses.models import ContentPlacement
        qs = ContentPlacement.objects.filter(course=course) if course is not None \
            else ContentPlacement.objects.filter(parent_module_id=module_id)
        items = []
        for p in qs.select_related('lecture', 'document', 'assessment').order_by('order', 'id'):
            if p.module_id:
                items += Command._items(module_id=p.module_id)
            elif p.lecture_id:
                items.append(('lecture', p.lecture))
            elif p.document_id:
                items.append(('document', p.document))
            elif p.assessment_id:
                items.append(('quiz', p.assessment))
        return items

    def _ensure_interactive(self, course, spec):
        """Chapters and two in-video questions on the first lecture of every module (created once)."""
        from courses.models import ContentPlacement
        from interactive.models import ON_WRONG_CONTINUE, ON_WRONG_RETRY, LectureChapter, LectureCheckpoint
        modules = ContentPlacement.objects.filter(course=course, module__isnull=False).order_by('order', 'id')
        for p, (_title, topic, _children, _pdf) in zip(modules, spec['modules']):
            first = next((x for kind, x in self._items(module_id=p.module_id) if kind == 'lecture'), None)
            if first is None:
                continue
            total = first.duration_seconds or 600
            if not LectureChapter.objects.filter(lecture=first).exists():
                for title, frac in CHAPTERS:
                    LectureChapter.objects.create(lecture=first, title=title, start_seconds=int(total * frac),
                                                  created_by=self.author)
            if not LectureCheckpoint.objects.filter(lecture=first).exists():
                choice_qs = [q for t in (topic, 'Reading') for q in self.bank[t] if q.question_type in ('MCQ', 'TRUE_FALSE')]
                for at, source, rule in ((0.5, choice_qs[0], ON_WRONG_CONTINUE), (0.8, choice_qs[1], ON_WRONG_RETRY)):
                    q = self._in_video_question(source)
                    LectureCheckpoint.objects.create(
                        lecture=first, at_seconds=int(total * at), question=q, on_wrong=rule, created_by=self.author,
                        feedback_correct='أحسنت! إجابة صحيحة.', feedback_wrong='راجع هذا الجزء من الشرح ثم أكمل.')

    def _in_video_question(self, source):
        """The question's own in-video copy. The bank's originals sit in the quizzes, and an exam question can never be
        an in-video one (interactive.services.validate_checkpoint): the studio would refuse every edit of it."""
        from courses.models import Question, QuestionChoice
        text = f'Quick check: {source.text}'
        q = self.tracked(Question, text=text, topic=source.topic)
        if q is None:
            q = self.track(Question.objects.create(question_type=source.question_type, text=text, topic=source.topic,
                                                   difficulty=source.difficulty, created_by=source.created_by))
            for c in source.choices.order_by('order', 'id'):
                QuestionChoice.objects.create(question=q, text=c.text, is_correct=c.is_correct, order=c.order)
        return q

    def _exam_rules(self):
        """The two final exams show the optional rules: a pass mark, a close date and answer details that open later."""
        from courses.models import Assessment
        closes = (timezone.localtime(self.now) + timedelta(days=5)).replace(hour=20, minute=0, second=0, microsecond=0)
        exam = self.tracked(Assessment, title=COURSES[0]['final_exam'][0])
        if exam is not None:
            Assessment.objects.filter(pk=exam.pk).update(pass_mark_pct=50, closes_at=closes)
        # the writing exam hides its answer details for three days (courses.results_detail): the grade only until then
        writing = self.tracked(Assessment, title=COURSES[1]['final_exam'][0])
        if writing is not None:
            Assessment.objects.filter(pk=writing.pk).update(
                results_detail='AFTER_DATE', results_detail_at=closes - timedelta(days=2))

    # ── students ─────────────────────────────────────────────────────────────
    def _names(self, gender):
        first = self.rng.choice(FIRST_M if gender == 'M' else FIRST_F)
        return first, self.rng.choice(FIRST_M), self.rng.choice(FIRST_M), self.rng.choice(LAST)

    def _joined(self, persona):
        lo, _hi = persona[4]
        start_frac = max(0.0, lo - 0.05) if lo > 0 else self.rng.uniform(0, 0.15)
        return self.start + timedelta(days=self.days * start_frac, hours=self.rng.randint(8, 22))

    def seed_students(self):
        from settings_app.models import ContactTimeSlot, EducationSystem, EnglishLevel, Governorate, Nationality
        from students.models import AdultLearner, GeneralSecondaryStudent, IGStudent
        egypt = Nationality.objects.filter(name_ar__contains='مصر').first() or Nationality.objects.first()
        govs = list(Governorate.objects.all()[:8]) or [Governorate.objects.first()]
        slot = ContactTimeSlot.objects.first()
        levels = list(EnglishLevel.objects.all())
        system = EducationSystem.objects.order_by('id').first()
        self.students = []  # (user, persona or None, track, profile, status)
        weights = [p[1] for p in PERSONAS]
        self.spec_phones = {ph for ph, _r, _n in STAFF}

        def png(name):
            return ContentFile(self.png, name=f'{name}_{uuid.uuid4().hex[:8]}.png')

        n = 0
        for track, count in STUDENT_PLAN:
            for i in range(count):
                n += 1
                ph = phone(5100 + n)
                self.spec_phones.add(ph)
                # every draw happens on every run, so each student keeps the same persona, name and dates
                main = ph == MAIN_STUDENT
                persona = self.rng.choices(PERSONAS, weights)[0]
                persona = PERSONAS[0] if main else PERSONAS[5] if n in RULE_BREAKERS else persona
                gender = self.rng.choice('MF')
                gender = 'M' if main else gender
                f, s, t, last = self._names(gender)
                joined = self._joined(persona)
                d = dict(age=self.rng.randint(15, 18), gov=self.rng.choice(govs), grade=self.rng.choice('3332'),
                         school=self.rng.choice(SCHOOLS), job=self.rng.choice(['مهندس', 'طبيب', 'محاسب', 'معلم']),
                         day=self.rng.choice(['sun', 'mon', 'tue', 'wed', 'thu']), adult_age=self.rng.randint(20, 40),
                         level=self.rng.choice(levels), occ=self.rng.choice(['محاسب', 'مهندس', 'صيدلي', 'مصمم']))
                status = student_status(track, i, count)
                user = self.tracked(User, phone_number=ph)
                new_parents = set()
                if user is None:
                    if track == 'SCHOOL':
                        # registration links the parent accounts by phone and REUSES an existing one: never let it
                        # attach a real account to a demo student (it would get the demo password and be deleted)
                        for pp in (phone(FATHER_BASE + n), phone(MOTHER_BASE + n)):
                            self._refuse_real(pp)
                    user = self._demo_user(ph, user_type='STUDENT', student_type=track)
                    common = dict(user=user, first_name=f, last_name=last, age=d['age'], nationality=egypt)
                    if track == 'SCHOOL':
                        GeneralSecondaryStudent.objects.create(
                            **common, second_name=s, third_name=t, gender=gender, governorate=d['gov'],
                            academic_grade='3' if main else d['grade'], education_system=system, school_name=d['school'],
                            personal_phone=ph, father_phone=phone(FATHER_BASE + n), mother_phone=phone(MOTHER_BASE + n),
                            email=f'student{n}@example.com', guardian_occupation=d['job'],
                            preferred_contact_day=d['day'], preferred_contact_time=slot,
                            birth_certificate=png('birth'), national_id_card=png('nid'))
                    elif track == 'IG':
                        IGStudent.objects.create(**common, second_name=s, third_name=t, whatsapp_number=ph,
                                                 birth_certificate=png('birth'), national_id_card=png('nid'))
                    else:
                        common['age'] = d['adult_age']
                        AdultLearner.objects.create(
                            **common, gender=gender, governorate=d['gov'], phone_number=ph, whatsapp_number=ph,
                            email=f'adult{n}@example.com', preferred_contact_time=slot, preferred_contact_day='sat',
                            current_english_level=d['level'], learning_goal='تحسين المحادثة والكتابة للعمل',
                            occupation=d['occ'])
                    User.objects.filter(pk=user.pk).update(full_name=f'{f} {s} {last}')
                    if track == 'SCHOOL':
                        new_parents = set(GeneralSecondaryStudent.objects.get(user=user)
                                          .parent_links.values_list('parent_id', flat=True))
                prof = self._profile(user)
                if track == 'SCHOOL':
                    # only parents created with this demo student (now or on an earlier run) are demo rows; a real
                    # account linked later (a staff edit of the phones) is left alone
                    known = set(demo_user_ids())
                    for link in prof.parent_links.select_related('parent'):
                        if link.parent_id in new_parents or link.parent_id in known:
                            self.track(link.parent)
                            self.spec_phones.add(link.parent.phone_number)
                        else:
                            self.stdout.write(self.style.WARNING(
                                f'Left alone: a non-demo parent account is linked to demo student {ph}.'))
                self._set_status(user, prof, status, joined)
                user.refresh_from_db()
                self.students.append((user, persona if status == 'approved' else None, track, prof, status))
        self.main = next(u for u, *_ in self.students if u.phone_number == MAIN_STUDENT)

    @staticmethod
    def _profile(user):
        for attr in ('student_profile', 'ig_student_profile', 'adult_learner_profile'):
            prof = getattr(user, attr, None)
            if prof is not None:
                return prof
        raise CommandError(f'demo student {user.phone_number} has no profile')

    def _set_status(self, user, prof, status, joined):
        """Put the specified status back (staff may have approved or suspended demo students during a demo)."""
        approved = status in ('approved', 'suspended')
        suspended = status == 'suspended'
        type(prof).objects.filter(pk=prof.pk).update(
            is_approved=approved, approved_by=self.admin if approved else None,
            approved_at=joined + timedelta(hours=6) if approved else None, created_at=joined)
        User.objects.filter(pk=user.pk).update(
            date_joined=joined, is_active=status not in ('rejected', 'suspended'), is_suspended=suspended,
            suspended_at=joined + timedelta(days=3) if suspended else None, suspended_by=self.admin if suspended else None,
            suspension_reason='مشاركة حسابه مع طالب آخر (بيانات تجريبية)' if suspended else '',
            must_change_password=False, last_login=None)

    def prune(self):
        """Demo users that are no longer in the spec (an older layout of this command) are deleted."""
        stale = User.objects.filter(pk__in=demo_user_ids()).exclude(phone_number__in=self.spec_phones)
        if stale.exists():
            files = self._user_files(stale)
            n = stale.count()
            stale.delete()
            DemoRecord.objects.filter(content_type=ContentType.objects.get_for_model(User)) \
                .exclude(object_id__in=User.objects.values('pk')).delete()
            self._delete_files(files)
            self.stdout.write(f'Pruned {n} demo users of an older layout.')

    # ── rolling activity ─────────────────────────────────────────────────────
    def clear_activity(self):
        """Delete every activity row of the demo users; it is rebuilt relative to now."""
        from courses.models import AssessmentAttempt, AssessmentStart, LectureProgress, StudyDay, StudyGoal
        from interactive.models import CheckpointAttempt
        from notifications.models import Notification
        from payments.models import Cart, Enrollment, Order
        from students.models import StudentNote
        from tracking.models import BehaviorEvent, BehaviorSession
        uids = demo_user_ids()
        files = [o.payment_proof for o in Order.objects.filter(user_id__in=uids).exclude(payment_proof='')]
        with transaction.atomic():
            for model, field in ((BehaviorEvent, 'user_id'), (BehaviorSession, 'user_id'), (CheckpointAttempt, 'user_id'),
                                 (AssessmentAttempt, 'user_id'), (AssessmentStart, 'user_id'),
                                 (LectureProgress, 'user_id'), (StudyDay, 'user_id'), (StudyGoal, 'user_id'),
                                 (Enrollment, 'user_id'), (Order, 'user_id'), (Cart, 'user_id'),
                                 (StudentNote, 'student_id'), (Notification, 'user_id')):
                model.objects.filter(**{f'{field}__in': uids}).delete()
        self._delete_files(files)

    def _order(self, user, courses, when, *, status='PAID', method=None, proof=None, reason=''):
        from payments.models import Enrollment, Order, OrderItem, SaleEvent
        method = method or self.rng.choice(['DUMMY_CARD', 'DUMMY_WALLET', 'INSTAPAY'])
        o = Order.objects.create(user=user, payment_method=method, total_amount=sum(c.price for c in courses),
                                 status='PENDING' if status == 'PAID' else status)
        for c in courses:
            OrderItem.objects.create(order=o, course=c, title=c.title, price=c.price)
        upd = {'created_at': when}
        sales = self.staff['Sales'][0]
        if proof:
            o.payment_proof.save(f'demo_proof_{uuid.uuid4().hex[:8]}.png', ContentFile(self.png), save=False)
            o.payment_reference = f'IP{self.rng.randint(10 ** 8, 10 ** 9)}'
            o.save(update_fields=['payment_proof', 'payment_reference'])
            upd.update(proof_status=proof, proof_uploaded_at=when + timedelta(hours=1))
            if proof == Order.PROOF_REJECTED:
                upd.update(proof_rejection_reason=reason or 'صورة التحويل غير واضحة — يرجى إعادة الرفع.',
                           reviewed_by=sales, reviewed_at=when + timedelta(hours=5))
        if status == 'PAID':
            with SaleEvent.not_recorded():  # demo orders are never sales for the panel
                o.mark_paid()
            upd.update(paid_at=when + timedelta(hours=3), reviewed_by=sales, reviewed_at=when + timedelta(hours=3))
            Enrollment.objects.filter(order=o).update(created_at=when + timedelta(hours=3))
        Order.objects.filter(pk=o.pk).update(**upd)
        self.stats[f'orders_{status.lower()}'] += 1
        return o

    def seed_commerce(self):
        from payments.models import Cart, CartItem, Enrollment, Order
        paid_a, paid_b, free, camp, club = self.courses
        self.enrolled = defaultdict(list)  # user_id -> [(course, enrolled_at)]
        approved = [s for s in self.students if s[4] == 'approved']
        for k, (user, persona, track, prof, status) in enumerate(self.students):
            if status != 'approved':
                if status == 'pending' and self.rng.random() < 0.6:  # pending students already tried to buy
                    cart = Cart.objects.create(user=user)
                    CartItem.objects.create(cart=cart, course=paid_a if track == 'SCHOOL' else paid_b)
                continue
            when = user.date_joined + timedelta(hours=self.rng.randint(2, 48))
            wanted = [free]
            if track == 'SCHOOL' and getattr(prof, 'academic_grade', '') == '3':
                wanted.append(paid_a)
            if self.rng.random() < (0.75 if persona[0] in ('star', 'steady') else 0.45) or user.pk == self.main.pk:
                wanted.append(paid_b)
            paid = [c for c in wanted if c.price > 0]
            if paid:
                proof = Order.PROOF_ACCEPTED if k % 3 == 0 else None
                self._order(user, paid, when, method='INSTAPAY' if proof else None, proof=proof)
            Enrollment.objects.get_or_create(user=user, course=free, defaults={'source': 'FREE'})
            Enrollment.objects.filter(user=user, course=free).update(created_at=when + timedelta(hours=3))
            for c in wanted:
                self.enrolled[user.pk].append((c, when + timedelta(hours=3)))
        # orders in every other state over the last weeks (the Orders page tabs and the proof review queue)
        others = [s for s in approved if s[0].pk != self.main.pk]
        camp_pending = set()
        for k, (user, *_rest) in enumerate(others):
            ago = self.now - timedelta(days=self.rng.randint(1, min(30, self.days - 1)), hours=self.rng.randint(0, 12))
            if k % 6 == 1:
                self._order(user, [camp], ago, status='PENDING', method='INSTAPAY', proof=Order.PROOF_SUBMITTED)
                camp_pending.add(user.pk)
            elif k % 6 == 3:
                self._order(user, [club], ago, status='CANCELLED')
            elif k % 9 == 5:
                self._order(user, [camp], ago, status='PENDING', method='INSTAPAY', proof=Order.PROOF_REJECTED)
                camp_pending.add(user.pk)
            elif k % 9 == 7:
                self._order(user, [club], ago, status='PENDING')
        # a scholarship (admin grant) and a few revision-camp buyers
        ig = next((s[0] for s in approved if s[2] == 'IG'), None)
        if ig is not None:
            Enrollment.objects.get_or_create(user=ig, course=paid_a, defaults={'source': 'ADMIN'})
            self.enrolled[ig.pk].append((paid_a, ig.date_joined + timedelta(days=1)))
        paid_now = False
        for user, *_rest in others[::5]:
            if user.pk not in camp_pending:
                when = self.now - timedelta(days=self.rng.randint(3, 12))
                if not paid_now:   # one is paid right now: "this month" on the home page is not empty on the 1st either
                    when, paid_now = self.now - timedelta(hours=3), True
                self._order(user, [camp], when)
                self.enrolled[user.pk].append((camp, when + timedelta(hours=3)))

    def simulate_activity(self):
        for user, persona, track, prof, status in self.students:
            if persona is None:
                continue
            with transaction.atomic():
                self._simulate_student(user, persona)
        with transaction.atomic():
            self._teacher_notes()

    @staticmethod
    def _ip(user):
        return f'{DOC_IPS[user.pk % 3]}.{10 + user.pk % 240}'

    def _simulate_student(self, user, persona):
        from courses.models import AssessmentAttempt
        from tracking.models import BehaviorEvent, BehaviorSession
        name, _share, skill, p_active, (lo, hi) = persona
        rng = self.rng
        win_start = max(user.date_joined, self.start + timedelta(days=self.days * lo))
        win_end = self.start + timedelta(days=self.days * hi)
        pointers = {c.pk: 0 for c, _ in self.enrolled.get(user.pk, [])}
        course_by_id = {c.pk: c for c, _ in self.enrolled.get(user.pk, [])}
        events, attempts_to_date, progress, study = [], [], {}, defaultdict(int)
        ua = rng.choice(UAS)
        day = win_start
        while day < min(win_end, self.now - timedelta(hours=3)):
            if rng.random() < p_active:
                start = day.replace(hour=rng.choice(HOURS), minute=rng.randint(0, 59))
                if start > self.now - timedelta(hours=2):
                    break
                length = rng.randint(8, 75)
                key = f'demo-{user.pk}-{uuid.uuid4().hex[:10]}'
                sess = BehaviorSession.objects.create(user=user, session_id=key, user_agent=ua, ip_address=self._ip(user))
                t = start
                views = idle = 0

                def ev(kind, page, meta=None, at=None):
                    events.append(BehaviorEvent(session=sess, user=user, session_key=key, event_type=kind,
                                                page=page, metadata=meta or {}, timestamp=at or t))

                ev('session_start', '/dashboard')
                ev('page_view', '/dashboard', {'path': '/dashboard'})
                views += 1
                for _ in range(rng.randint(1, 3)):
                    if not pointers:
                        break
                    cid = rng.choice(list(pointers))
                    items = self.syllabus[cid]
                    if pointers[cid] >= len(items):
                        lectures = [x for x in items if x[0] == 'lecture']
                        if not lectures or rng.random() > 0.3:
                            continue
                        kind, obj = rng.choice(lectures)
                    else:
                        kind, obj = items[pointers[cid]]
                        pointers[cid] += 1
                    t += timedelta(minutes=rng.randint(1, 4))
                    if kind == 'lecture':
                        path = f'/courses/{cid}/lectures/{obj.pk}'
                        ev('page_view', path, {'path': path})
                        views += 1
                        total = obj.duration_seconds or 900
                        frac = min(1.0, max(0.1, rng.gauss(0.55 + skill * 0.45, 0.2)))
                        watched = int(total * frac)
                        self._progress(progress, cid, obj, t, watched, frac)
                        study[timezone.localtime(t).date()] += watched
                        self._answer_checkpoints(user, course_by_id[cid], obj, skill, t)
                        meta = {'course_id': cid, 'lecture_id': obj.pk, 'video_duration': total}
                        ev('video_play', path, {**meta, 'position': 0})
                        mid = int(watched * rng.uniform(0.3, 0.7))
                        ev('video_pause', path, {**meta, 'position': mid, 'duration': mid}, t + timedelta(seconds=mid))
                        if rng.random() < 0.3:
                            ev('video_seek', path, {**meta, 'from': mid, 'to': mid + 60}, t + timedelta(seconds=mid + 5))
                        if rng.random() < 0.25:
                            ev('tab_blur', path, {}, t + timedelta(seconds=mid + 10))
                            ev('tab_focus', path, {}, t + timedelta(seconds=mid + rng.randint(20, 200)))
                        ev('video_play', path, {**meta, 'position': mid}, t + timedelta(seconds=mid + 30))
                        rest = watched - mid
                        end_t = t + timedelta(seconds=watched + 30)
                        if frac >= 0.95:
                            ev('video_complete', path, {**meta, 'position': total, 'duration': rest, 'totalDuration': total}, end_t)
                        else:
                            ev('video_pause', path, {**meta, 'position': watched, 'duration': rest}, end_t)
                        t = end_t
                    elif kind == 'document':
                        path = f'/courses/{cid}/documents/{obj.pk}'
                        ev('page_view', path, {'path': path})
                        views += 1
                        t += timedelta(minutes=rng.randint(2, 8))
                    elif user.pk == self.main.pk and obj.assessment_type == 'EXAM':
                        continue  # the main student's exams stay on their to-do list (closes in a few days)
                    else:  # quiz / exam
                        path = f'/courses/{cid}/assessments/{obj.pk}'
                        ev('page_view', path, {'path': path})
                        is_exam = obj.assessment_type == 'EXAM'
                        ev('exam_start' if is_exam else 'quiz_start', path, {'assessment_id': obj.pk, 'title': obj.title})
                        minutes = rng.randint(6, 14) if not is_exam else rng.randint(25, 55)
                        attempt = self._submit(user=user, assessment=obj, course=course_by_id[cid],
                                               data={'answers': self._answers(obj, skill),
                                                     'duration_seconds': minutes * 60})
                        t += timedelta(minutes=minutes)
                        self._handed_in(attempt, t)
                        ev('exam_submit' if is_exam else 'quiz_submit', path,
                           {'assessment_id': obj.pk, 'title': obj.title, 'duration': minutes * 60})
                        attempts_to_date.append((attempt.pk, t, skill))
                        if not is_exam and skill < 0.6 and rng.random() < 0.3:
                            pointers[cid] -= 1  # weaker students sometimes retake a quiz
                if rng.random() < 0.3:
                    ev('idle_start', '/dashboard', {'threshold': 30}, t)
                    gap = rng.randint(40, 600)
                    idle += gap
                    ev('idle_end', '/dashboard', {'idle_duration': gap}, t + timedelta(seconds=gap))
                for _ in range(rng.randint(2, 8)):
                    ev('scroll', '/dashboard', {'y': rng.randint(0, 3000)}, t - timedelta(seconds=rng.randint(0, length * 60)))
                if name == 'rule_breaker' and rng.random() < 0.35:
                    bad = rng.choice(['screenshot_attempt', 'devtools_open', 'right_click', 'copy_text', 'adblock_detected',
                                      'download_tool_detected'])
                    meta = {'user_agent': 'Internet Download Manager/6.42'} if bad == 'download_tool_detected' else {}
                    if bad == 'copy_text':
                        meta = {'selected': 'Present perfect: have/has + past participle'}
                    events.append(BehaviorEvent(session=None if bad == 'download_tool_detected' else sess, user=user,
                                                session_key='server' if bad == 'download_tool_detected' else key,
                                                event_type=bad, page=f'/courses/{self.courses[0].pk}', metadata=meta,
                                                timestamp=t))
                elif name != 'rule_breaker' and rng.random() < 0.02:
                    ev('right_click', '/courses', {})
                end = max(t, start + timedelta(minutes=length))
                ev('session_end', '/dashboard', {}, end)
                BehaviorSession.objects.filter(pk=sess.pk).update(started_at=start, ended_at=min(end, self.now),
                                                                  page_views=views, total_idle_seconds=idle)
                self.stats['sessions'] += 1
            day += timedelta(days=1)
        BehaviorEvent.objects.bulk_create(events, batch_size=1000)
        self.stats['events'] += len(events)
        self._save_progress(progress, study, user)
        if attempts_to_date:
            User.objects.filter(pk=user.pk).update(last_login=max(t for _, t, _ in attempts_to_date))
        # teachers grade most written answers older than ~2 days; recent ones stay in the queue
        for attempt_id, when, sk in attempts_to_date:
            attempt = AssessmentAttempt.objects.get(pk=attempt_id)
            self.stats['attempts'] += 1
            if attempt.review_status != AssessmentAttempt.REVIEW_PENDING:
                continue
            if when > self.now - timedelta(days=2) or self.rng.random() < 0.25:
                self.stats['pending_reviews'] += 1
                continue
            self._grade(attempt, when, sk)

    def _grade(self, attempt, when, sk):
        from courses.grading import apply_review
        from courses.models import AssessmentAttempt
        items = []
        for r in attempt.answers:
            if r['is_correct'] is not None:
                continue
            max_marks = Decimal(r['marks'])
            frac = max(0.0, min(1.0, self.rng.gauss(sk, 0.15)))
            marks = (max_marks * Decimal(str(round(frac * 2) / 2))).quantize(Decimal('0.5'))
            tone = 'good' if frac > 0.75 else 'mid' if frac > 0.45 else 'weak'
            items.append({'question_id': r['id'], 'marks_awarded': str(min(marks, max_marks)),
                          'feedback': self.rng.choice(FEEDBACK[tone])})
        overall = self.rng.choice(FEEDBACK['good' if sk > 0.75 else 'mid' if sk > 0.5 else 'weak'])
        apply_review(attempt, self.rng.choice(self.teachers), {'answers': items, 'feedback': overall, 'finalize': True})
        AssessmentAttempt.objects.filter(pk=attempt.pk).update(
            reviewed_at=min(when + timedelta(hours=self.rng.randint(5, 40)), self.now))
        self.stats['graded'] += 1

    @staticmethod
    def _progress(cache, course_id, lecture, at, watched, frac):
        key = (course_id, lecture.pk)
        first, last, count, best, done = cache.get(key, (at, at, 0, 0, None))
        done = done or (at if frac >= 0.95 else None)
        cache[key] = (min(first, at), max(last, at), count + 1, max(best, watched), done)

    @staticmethod
    def _save_progress(cache, study, user):
        from courses.models import LectureProgress, StudyDay
        LectureProgress.objects.bulk_create([
            LectureProgress(user=user, course_id=cid, lecture_id=lid, last_opened_at=last, open_count=count,
                            watched_seconds=best, last_position_seconds=best, max_position_seconds=best,
                            last_heartbeat_at=last, completed_at=done,
                            completed_by=LectureProgress.COMPLETED_BY_WATCH if done else '')
            for (cid, lid), (_first, last, count, best, done) in cache.items()])
        for row in LectureProgress.objects.filter(user=user):  # first_opened_at is auto_now_add
            LectureProgress.objects.filter(pk=row.pk).update(first_opened_at=cache[(row.course_id, row.lecture_id)][0])
        StudyDay.objects.bulk_create([StudyDay(user=user, date=d, seconds=s) for d, s in study.items()])

    def _answer_checkpoints(self, user, course, lecture, skill, at):
        from interactive.models import CheckpointAttempt
        from interactive.services import AlreadyCompleted, submit_answer
        for cp in lecture.checkpoints.filter(is_active=True).select_related('question').prefetch_related('question__choices'):
            choices = list(cp.question.choices.all())
            right = [c.id for c in choices if c.is_correct]
            wrong = [c.id for c in choices if not c.is_correct]
            for _try in range(2):
                ok = self.rng.random() < skill
                try:
                    verdict = submit_answer(user=user, course=course, checkpoint=cp,
                                            data={'selected_choice_ids': right if ok or not wrong else wrong[:1]})
                except AlreadyCompleted:
                    break
                if verdict.get('completed'):
                    break
            CheckpointAttempt.objects.filter(user=user, checkpoint=cp, created_at__gt=at).update(
                created_at=at + timedelta(seconds=cp.at_seconds))

    def _answers(self, assessment, skill):
        penalty = {'EASY': 0.0, 'MEDIUM': 0.12, 'HARD': 0.3}
        out = {}
        for link in assessment.assessment_questions.select_related('question').prefetch_related('question__choices'):
            q = link.question
            p = max(0.05, skill - penalty.get(q.difficulty, 0.1))
            right = self.rng.random() < p
            if q.question_type == 'SHORT_ANSWER':
                good, weak = next((v for k, v in SHORT_ANSWERS.items() if q.text.startswith(k)), ('…', '…'))
                out[str(q.id)] = {'text_answer': good if right else weak}
                continue
            choices = list(q.choices.all())
            correct = [c.id for c in choices if c.is_correct]
            wrong = [c.id for c in choices if not c.is_correct]
            if right:
                sel = correct
            elif q.question_type == 'MULTI_SELECT':
                sel = correct[:1] + wrong[:1]
            else:
                sel = [self.rng.choice(wrong)] if wrong else []
            if self.rng.random() < 0.03:
                sel = []  # skipped question
            out[str(q.id)] = {'selected_choice_ids': sel}
        return out

    @staticmethod
    def _note_categories():
        from settings_app.models import NoteCategory
        return {c.name_en.upper().replace(' CONTACT', '').replace('BEHAVIOUR', 'BEHAVIOR'): c
                for c in NoteCategory.objects.all()}

    def _note(self, student, author, cat, body, days_ago, family=True):
        from students.models import StudentNote
        note = StudentNote.objects.create(student=student, author=author, category=cat, body=body,
                                          visible_to_family=family)
        StudentNote.objects.filter(pk=note.pk).update(
            created_at=self.now - timedelta(days=days_ago, hours=self.rng.randint(1, 9)))
        self.stats['notes'] += 1
        return note

    def _teacher_notes(self):
        affairs = self.staff['Student Affairs'][0]
        cats = self._note_categories()
        texts = {
            'struggling': [('ACADEMIC', 'ضعيف في الأزمنة المركبة — تم إرسال ورقة تدريبات إضافية.', True),
                           ('PARENT', 'تم التواصل مع ولي الأمر لمتابعة المذاكرة اليومية.', False)],
            'dropped': [('PARENT', 'لم يدخل المنصة منذ فترة — اتصلنا بولي الأمر ولم يرد، سنعاود الاتصال.', False)],
            'rule_breaker': [('BEHAVIOR', 'تم رصد محاولات تحميل وتصوير للمحاضرات — تم إنذار الطالب.', True),
                             ('PARENT', 'تم إبلاغ ولي الأمر بالمخالفات وسياسة المنصة.', False)],
            'star': [('ACADEMIC', 'Excellent level — suggested for the advanced writing group.', True)],
            'steady': [('ACADEMIC', 'مستوى ثابت، يحتاج مزيدًا من التدريب على الكتابة.', True)],
        }
        for user, persona, track, prof, status in self.students:
            if persona is None or persona[0] not in texts or user.pk == self.main.pk:
                continue
            for i, (cat, body, family) in enumerate(texts[persona[0]]):
                author = affairs if cat == 'PARENT' else self.rng.choice(self.teachers)
                self._note(user, author, cats.get(cat), body, self.rng.randint(1, 20) + i, family)

    # ── today, the showcase student, staff ──────────────────────────────────
    def seed_today(self):
        """Activity in the last hours (the overview's "today" figures) and two students online now (a session of the
        last two hours that has not ended). Relative to the real clock, not the hour --now stands for."""
        from courses.models import LectureProgress
        from tracking.models import BehaviorEvent, BehaviorSession
        now = max(timezone.now(), self.now)
        # never before local midnight: a run just after midnight must still count as "today" (the overview's figures)
        midnight = timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0)
        active = [s for s in self.students if s[1] is not None and self.enrolled.get(s[0].pk)][:8]
        for k, (user, *_rest) in enumerate(active):
            ongoing = k < 2
            start = now - (timedelta(minutes=8 + k) if ongoing else timedelta(hours=1 + k % 3, minutes=10 * k))
            start = min(max(start, midnight + timedelta(seconds=10 * k)), now)
            end = min(start + timedelta(minutes=25), now)
            key = f'demo-{user.pk}-{uuid.uuid4().hex[:10]}'
            sess = BehaviorSession.objects.create(user=user, session_id=key, user_agent=UAS[k % 3], ip_address=self._ip(user))

            def ev(kind, page, meta, at):
                return BehaviorEvent(session=sess, user=user, session_key=key, event_type=kind, page=page,
                                     metadata=meta, timestamp=at)
            evs = [ev('session_start', '/dashboard', {}, start), ev('page_view', '/dashboard', {'path': '/dashboard'}, start)]
            # a lecture opened for the first time today (the "lectures started today" figure)
            opened = set(LectureProgress.objects.filter(user=user).values_list('course_id', 'lecture_id'))
            course, lecture = next(((c, o) for c, _ in self.enrolled[user.pk] for kind, o in self.syllabus[c.pk]
                                    if kind == 'lecture' and (c.pk, o.pk) not in opened), (None, None))
            if lecture is not None:
                path = f'/courses/{course.pk}/lectures/{lecture.pk}'
                evs.append(ev('video_play', path, {'course_id': course.pk, 'lecture_id': lecture.pk, 'position': 0},
                              min(start + timedelta(minutes=1), now)))
                LectureProgress.objects.create(user=user, course=course, lecture=lecture, last_opened_at=start,
                                               watched_seconds=120, last_position_seconds=120, max_position_seconds=120)
            if not ongoing:
                evs.append(ev('session_end', '/dashboard', {}, end))
            BehaviorEvent.objects.bulk_create(evs)
            BehaviorSession.objects.filter(pk=sess.pk).update(
                started_at=start, ended_at=None if ongoing else end, page_views=2)
            User.objects.filter(pk=user.pk).update(last_login=start)
            self.stats['sessions'] += 1

    def _minutes_this_week(self, user):
        """Study minutes in the calendar week of the real clock (it starts on Monday): a run early on a Monday would
        leave "this week" and the weekly goal at 0."""
        from courses.models import StudyDay
        from courses.progress import study_minutes, week_bounds
        from tracking.models import BehaviorSession
        now = max(timezone.now(), self.now)
        monday, sunday = week_bounds(timezone.localtime(now).date())
        if not study_minutes(user, monday, sunday):
            StudyDay.objects.update_or_create(user=user, date=timezone.localtime(now).date(), defaults={'seconds': 900})
        start = timezone.make_aware(datetime.combine(monday, datetime.min.time()))
        if not BehaviorSession.objects.filter(user=user, started_at__gte=start, ended_at__gt=F('started_at')).exists():
            sess = BehaviorSession.objects.create(user=user, session_id=f'demo-{user.pk}-{uuid.uuid4().hex[:10]}',
                                                  user_agent=UAS[0], ip_address=self._ip(user))
            # at least a minute long, also in the first minute of the week
            BehaviorSession.objects.filter(pk=sess.pk).update(
                started_at=start, ended_at=max(min(start + timedelta(minutes=25), now), start + timedelta(minutes=1)), page_views=2)
            self.stats['sessions'] += 1

    def seed_showcase(self):
        """The main student (and so their parent): every student page has data, and each state is shown once."""
        from courses.models import AssessmentAttempt, LectureProgress, StudyDay, StudyGoal
        from notifications.models import Notification
        from payments.models import Cart, CartItem, Order
        me = self.main
        _grammar, _reading, _free, camp, club = self.courses
        StudyGoal.objects.create(user=me, weekly_minutes=180)
        cart, _ = Cart.objects.get_or_create(user=me)
        CartItem.objects.get_or_create(cart=cart, course=club)
        self._order(me, [camp], self.now - timedelta(days=2), status='PENDING', method='INSTAPAY',
                    proof=Order.PROOF_REJECTED, reason='المبلغ في صورة التحويل لا يطابق قيمة الطلب — يرجى إعادة الرفع.')
        self._order(me, [club], self.now - timedelta(days=20), status='CANCELLED')
        # a lesson the student marked done themselves, and study minutes this week and last week
        row = LectureProgress.objects.filter(user=me, completed_at__isnull=True).order_by('id').first()
        if row is not None:
            LectureProgress.objects.filter(pk=row.pk).update(completed_at=self.now - timedelta(days=1),
                                                             completed_by=LectureProgress.COMPLETED_BY_STUDENT)
        today = timezone.localtime(self.now).date()
        for back in range(14):
            if back % 3 != 2:
                day, _ = StudyDay.objects.get_or_create(user=me, date=today - timedelta(days=back), defaults={'seconds': 0})
                StudyDay.objects.filter(pk=day.pk).update(seconds=max(day.seconds, 900 + 300 * (back % 4)))
        self._minutes_this_week(me)
        # one written answer waiting for the teacher, and at least one result graded by a teacher
        enrolled = {c.pk: c for c, _ in self.enrolled[me.pk]}
        written = [(cid, o) for cid in enrolled for kind, o in self.syllabus[cid]
                   if kind == 'quiz' and o.assessment_questions.filter(question__question_type='SHORT_ANSWER').exists()]
        if written and not AssessmentAttempt.objects.filter(user=me, review_status=AssessmentAttempt.REVIEW_PENDING).exists():
            cid, quiz = written[-1]
            attempt = self._submit(user=me, assessment=quiz, course=enrolled[cid],
                                   data={'answers': self._answers(quiz, 0.9), 'duration_seconds': 540})
            self._handed_in(attempt, self.now - timedelta(hours=5))
        if written and not AssessmentAttempt.objects.filter(user=me, reviewed_by__isnull=False).exists():
            cid, quiz = written[0]
            attempt = self._submit(user=me, assessment=quiz, course=enrolled[cid],
                                   data={'answers': self._answers(quiz, 0.9), 'duration_seconds': 600})
            when = self.now - timedelta(days=4)
            self._handed_in(attempt, when)
            self._grade(AssessmentAttempt.objects.get(pk=attempt.pk), when, 0.9)
        # notes for the family and an internal one; the bell: graded results and a shared note (some read)
        cats = self._note_categories()
        teacher = self.teachers[0]
        shared = self._note(me, teacher, cats.get('ACADEMIC'), 'أداء ممتاز في وحدة الأزمنة — استمر على المراجعة اليومية.', 3)
        self._note(me, self.staff['Student Affairs'][0], cats.get('PARENT'), 'تم الاتصال بولي الأمر لتهنئته بمستوى الطالب.', 9)
        self._note(me, teacher, cats.get('ACADEMIC'), 'ملاحظة داخلية: يُرشَّح لمجموعة الكتابة المتقدمة.', 1, family=False)
        Notification.objects.get_or_create(user=me, kind=Notification.KIND_NOTE_SHARED, source=f'note:{shared.pk}',
                                           defaults={'title': 'ملاحظة جديدة من المعلم', 'link': '/account'})
        graded = AssessmentAttempt.objects.filter(user=me, reviewed_by__isnull=False).select_related('assessment')
        for k, attempt in enumerate(graded.order_by('-submitted_at')[:3]):
            n, _ = Notification.objects.get_or_create(
                user=me, kind=Notification.KIND_EXAM_GRADED, source=f'attempt:{attempt.pk}',
                defaults={'title': f'تم تصحيح: {attempt.assessment.title}'[:200],
                          'body': f'النتيجة النهائية {round(attempt.final_pct or 0)}%', 'link': f'/results/{attempt.pk}'})
            Notification.objects.filter(pk=n.pk).update(created_at=self.now - timedelta(days=k + 1),
                                                        read_at=self.now - timedelta(days=k) if k else None)
        User.objects.filter(pk=me.pk).update(last_login=self.now - timedelta(minutes=30))
        # a student whose password a staff member reset (PR 152): they must choose their own at the next login
        reset = next((u for u, p, _t, _pr, s in self.students if p and p[0] == 'steady' and u.pk != me.pk), None)
        if reset is not None:
            User.objects.filter(pk=reset.pk).update(must_change_password=True)

    @staticmethod
    def _submit(user, assessment, course, data, started_at=None):
        """Hand in a seeded paper. A timed one is started first, as on the student's page: without a start a paper that happens
        to hold no answer is refused. `started_at`: before the paper's first recording, which must belong to the sitting."""
        from courses.grading import submit_attempt
        from courses.models import AssessmentStart
        if assessment.time_limit:
            AssessmentStart.objects.create(user=user, assessment=assessment, course=course,
                                           started_at=started_at or timezone.now() - timedelta(seconds=data['duration_seconds']))
        return submit_attempt(user=user, assessment=assessment, course=course, data=data)[0]

    @staticmethod
    def _handed_in(attempt, when):
        """Date a seeded attempt, and give a timed one the start a student's page would have recorded (else it is marked late
        and its questions stay hidden, courses.grading.questions_withheld)."""
        from courses.models import AssessmentAttempt, AssessmentStart
        AssessmentAttempt.objects.filter(pk=attempt.pk).update(submitted_at=when)
        AssessmentStart.objects.filter(attempt=attempt).update(
            started_at=when - timedelta(seconds=attempt.duration_seconds), submitted_late=False, made_at_submit=False)

    # ── AI speaking (docs/AI_SPEAKING_LMS.md) ────────────────────────────────
    def seed_speaking(self):
        """A demo exam course with a SPEAKING question, recordings in every state (ready with a result in the real
        shape, pending, failed) for a few students, and the speaking settings. The rows exist whether or not the
        signed feature `ai_speaking` is on (it only gates what is shown); the minutes, packs and extra-minute requests
        the staff pages show come from the reviewer service, which a local demo does not have: run the demo server with
        SPEAKING_DEMO=1 (speaking/client.py DemoReviewerClient)."""
        from unittest import mock

        from django.test.utils import override_settings

        from core import feature_entitlements as fe
        from courses.models import (
            Assessment, AssessmentAttempt, AssessmentQuestion, ContentPlacement, Course, CourseModule, Question,
            QuestionTopic,
        )
        from payments.models import Enrollment
        from settings_app.models import EnglishLevel
        from speaking import services as sp
        from speaking.models import POLICY_TEACHER, PronunciationGuide, SpeakingAttempt, SpeakingConfig, SpeakingSettings
        from speaking.rhythm import split_words

        topic = self.tracked(QuestionTopic, name='Speaking') or self.track(
            QuestionTopic.objects.create(name='Speaking', name_ar='المحادثة'))
        question = self.tracked(Question, text=SPEAKING_Q['text'])
        if question is None:
            question = self.track(Question.objects.create(
                question_type='SPEAKING', text=SPEAKING_Q['text'], topic=topic, difficulty='MEDIUM',
                created_by=self.teachers[0]))
        SpeakingConfig.objects.update_or_create(question=question, defaults=SPEAKING_Q['config'])
        config = SpeakingConfig.objects.get(question=question)
        # marks and a word note, no recording: a made-up voice would teach nothing
        PronunciationGuide.objects.get_or_create(question=question, defaults={
            'rhythm': SPEAKING_GUIDE, 'words': split_words(config.reference_text), 'updated_by': self.teachers[0]})
        exam = self.tracked(Assessment, title=SPEAKING_COURSE['exam'])
        if exam is None:
            exam = self.track(Assessment.objects.create(
                title=SPEAKING_COURSE['exam'], assessment_type='EXAM', time_limit=20, reveal_answers='AFTER_SUBMIT',
                created_by=self.author))
            mcqs = [q for q in self.bank['Vocabulary'] if q.question_type == 'MCQ'][:2]   # never an empty exam while the feature is off
            for order, q in enumerate([*mcqs, question]):
                AssessmentQuestion.objects.create(assessment=exam, question=q, order=order,
                                                  marks=Decimal('10') if q.pk == question.pk else Decimal('2'))
        for order, spec in enumerate(SPEAKING_EXTRA_Q, start=10):   # one more question per language (en-GB, fr-FR)
            extra = self.tracked(Question, text=spec['text']) or self.track(Question.objects.create(
                question_type='SPEAKING', text=spec['text'], topic=topic, difficulty='MEDIUM', created_by=self.teachers[0]))
            SpeakingConfig.objects.update_or_create(question=extra, defaults=spec['config'])
            AssessmentQuestion.objects.get_or_create(assessment=exam, question=extra,
                                                     defaults={'order': order, 'marks': Decimal('10')})
        course = self.tracked(Course, title=SPEAKING_COURSE['title'])
        if course is None:
            course = self.track(Course.objects.create(
                title=SPEAKING_COURSE['title'], description=SPEAKING_COURSE['description'], price=Decimal('0'),
                is_for_all_systems=True, english_level=EnglishLevel.objects.order_by('id').first(), order=len(COURSES),
                created_by=self.author))
            unit = self.track(CourseModule.objects.create(title='Read aloud — اقرأ بصوت عالٍ', created_by=self.author))
            ContentPlacement.objects.create(course=course, module=unit, order=0, created_by=self.author)
            ContentPlacement.objects.create(parent_module=unit, assessment=exam, order=0, created_by=self.author)
        # the one settings row: set (and tracked, so --remove deletes it) only when this seed made it or made it before
        existed = SpeakingSettings.objects.filter(pk=1).exists()
        row = SpeakingSettings.load()
        if not existed or demo_ids(SpeakingSettings):
            row.default_student_minutes, row.show_usage_page, row.out_of_minutes_policy = 20, True, POLICY_TEACHER
            row.save()
            self.track(row)

        SpeakingAttempt.objects.filter(user_id__in=demo_user_ids()).delete()   # rebuilt relative to now
        takers = [u for u, persona, _t, _p, status in self.students if persona and status == 'approved'
                  and u.pk != self.main.pk][:5]
        people = [self.main, *takers]
        for user in people:
            Enrollment.objects.get_or_create(user=user, course=course, defaults={'source': 'FREE'})
        plan = [  # (student, [(state, minutes ago, SPEAKING_RESULTS key)], submitted with the last recording?)
            (people[0], [('ready', 3 * 1440, 'fair'), ('ready', 1440, 'good')], True),
            (people[1], [('ready', 2 * 1440, 'weak')], True),
            (people[2], [('pending', 90, None)], True),
            (people[3], [('failed', 5 * 1440, None)], False),
            (people[4], [('ready', 180, 'good')], False),
            # no recording: the student's minutes ran out before the exam (policy teacher_decides: the teacher decides)
            (people[5], [], True),
        ] if len(people) == 6 else []
        feature_on = frozenset(fe.enabled_features()) | {'exams', 'ai_speaking'}
        with override_settings(SPEAKING_DEMO=True), _features_on(fe, feature_on):
            for user, recordings, submit in plan:
                rows = []
                for no, (state, ago, key) in enumerate(recordings, 1):
                    sa = SpeakingAttempt.objects.create(
                        user=user, course=course, assessment=exam, question_id=question.pk, attempt_no=no,
                        attempt_key=sp.attempt_key(user.pk, exam.pk, question.pk, no), status=state,
                        remote_id=str(uuid.uuid5(uuid.NAMESPACE_URL, f'seed-speaking-{user.pk}-{no}')),
                        recording_seconds=12 if key != 'weak' else 17)
                    if state == 'ready':
                        sa.result = sp.normalize_result(sp._service_result(SPEAKING_RESULTS[key]), config)
                    elif state == 'failed':
                        sa.error = 'audio_rejected_422'
                    sa.save()
                    SpeakingAttempt.objects.filter(pk=sa.pk).update(created_at=self.now - timedelta(minutes=ago),
                                                                    updated_at=self.now - timedelta(minutes=ago))
                    rows.append(sa)
                if submit:
                    answers = {str(question.pk): {'recording_id': rows[-1].pk}} if rows else {
                        str(link.question_id): {'selected_choice_ids': [link.question.choices.filter(is_correct=True).first().pk]}
                        for link in exam.assessment_questions.filter(question__question_type='MCQ')}
                    with mock.patch.object(sp, 'minutes_used_up', return_value=not rows):   # no recording = out of minutes
                        attempt = self._submit(user=user, assessment=exam, course=course, data={
                            'answers': answers, 'duration_seconds': 420},
                            started_at=self.now - timedelta(minutes=1 + max(r[1] for r in recordings)) if rows else None)
                    when = self.now - timedelta(minutes=(recordings[-1][1] if rows else 60) - 5)
                    self._handed_in(attempt, when)
        self.stats['speaking'] = SpeakingAttempt.objects.filter(user_id__in=demo_user_ids()).count()

    # ── VStream (docs/VSTREAM_VIDEO.md) ──────────────────────────────────────
    def _seed_unattached(self, video_uuid, library):
        """A READY video its lecture did not take, tries used up: the studio of the last lecture of the first course says
        so and offers "Put it on the lecture" (which needs no VStream). A rerun puts this state back."""
        from courses.models import Lecture
        from vstream.models import VStreamVideo
        from vstream.services import MAX_ATTACH_TRIES
        from vstream.upload import video_digest
        lecture = [o for kind, o in self.syllabus[self.courses[0].pk] if kind == 'lecture'][-1]
        lecture.refresh_from_db()
        if lecture.video_source == 'VSTREAM':          # someone pressed the button in the demo
            vid = YOUTUBE_IDS[0]
            Lecture.objects.filter(pk=lecture.pk).update(
                video_source='EXTERNAL', video_provider='YOUTUBE', external_video_id=vid, vstream_video=None,
                video_url=f'https://www.youtube.com/watch?v={vid}')
            lecture.refresh_from_db()
        created = self.now - timedelta(days=1, hours=1)
        video, _ = VStreamVideo.objects.update_or_create(uuid=video_uuid, defaults=dict(
            library_uuid=library, title=lecture.title, status='READY', pipeline_stage='READY', progress=100,
            failed_reason='', duration_seconds=lecture.duration_seconds, size_bytes=150_000_000, created_by=self.author,
            renditions=[{'height': 720}], ready_at=created + timedelta(minutes=9),
            last_event_at=created + timedelta(minutes=9), last_synced_at=self.now, target_lecture_id=lecture.pk,
            original_filename='lecture.mp4', attached_at=None, attach_failures=MAX_ATTACH_TRIES, attach_retry_at=None,
            attach_over=video_digest(lecture)))
        VStreamVideo.objects.filter(pk=video.pk).update(created_at=created)

    def seed_vstream(self):
        """Five demo videos (ready, processing 60 %, failed with a reason, abandoned, ready but not on its lecture), 30 days of usage and a few webhook
        events, keyed by fixed ids so a rerun updates them. These tables are KEPT FOREVER in the app (no code path
        deletes them); only `--remove` of this LOCAL-demo command drops the rows of the demo library
        (`remove_vstream`, a raw delete; seed_demo refuses production). Rows exist whether or not the
        signed feature `vstream_video` is on; it only gates what is shown."""
        import uuid as uuidlib

        from vstream.models import VStreamUsageSnapshot, VStreamVideo, VStreamWebhookEvent
        ns = uuidlib.UUID('6f1d2c3a-0000-4000-8000-00000000de30')
        library = '00000000-0000-4000-8000-00000000de30'   # the Demo client's library
        specs = (('READY', 'Demo lecture: grammar', 100, '', 754, 'READY', 220_000_000, 3),
                 ('PROCESSING', 'Demo lecture: listening', 60, '', None, 'ENCODING', 90_000_000, 0),
                 ('FAILED', 'Demo lecture: broken file', 20, 'unsupported codec', None, 'FAILED', 12_000_000, 2),
                 ('ABANDONED', 'Demo lecture: never finished upload', 0, '', None, 'UPLOADING', None, 40))
        videos = {}
        for status, title, progress, reason, duration, stage, size, days_ago in specs:
            created = self.now - timedelta(days=days_ago, hours=1)
            video, _ = VStreamVideo.objects.update_or_create(uuid=str(uuidlib.uuid5(ns, title)), defaults=dict(
                library_uuid=library, title=title, status=status, pipeline_stage=stage, progress=progress,
                failed_reason=reason, duration_seconds=duration, size_bytes=size, created_by=self.author,
                renditions=[{'height': 720}, {'height': 480}] if status == 'READY' else [],
                ready_at=created + timedelta(minutes=9) if status == 'READY' else None,
                last_event_at=created + timedelta(minutes=9) if status in ('READY', 'FAILED') else None,
                last_synced_at=self.now))
            VStreamVideo.objects.filter(pk=video.pk).update(created_at=created)   # auto_now_add: set the demo history
            videos[status] = video
        self._seed_unattached(str(uuidlib.uuid5(ns, 'Demo lecture: not on its lecture')), library)
        for n, (event, status, result) in enumerate((('video.uploaded', 'READY', 'applied'), ('video.ready', 'READY', 'applied'),
                                                     ('video.ready', 'READY', 'duplicate'), ('video.failed', 'FAILED', 'applied'),
                                                     ('security.event', 'READY', 'ignored'))):
            VStreamWebhookEvent.objects.update_or_create(event_id=f'evt_demo_{n:02d}', defaults=dict(
                event=event, video_uuid=videos[status].uuid, library_uuid=library, result=result,
                created_at_remote=self.now - timedelta(hours=5 - n), payload={'id': f'evt_demo_{n:02d}', 'event': event}))
        for d in range(30):
            day = (self.now - timedelta(days=29 - d)).date()
            last = d == 29
            VStreamUsageSnapshot.objects.update_or_create(library_uuid=library, date=day, defaults=dict(
                storage_bytes=300_000_000 + d * 5_000_000, bandwidth_bytes_day=800_000_000 + (d % 7) * 150_000_000,
                views_day=20 + d % 9 * 4, play_seconds_total=40_000 + d * 1_500, videos_count=5,
                raw_json={'demo': True}, fetched_at=self.now if last else self.now - timedelta(days=29 - d)))
        self.seed_vstream_lecture(videos['READY'])
        self.stats['vstream'] = VStreamVideo.objects.filter(library_uuid=library).count()

    def seed_vstream_lecture(self, video):
        """A lecture of the free course that plays the READY demo video, so the student page shows the stand-in player.
        Only where it can play: VSTREAM_MODE=demo and the feature signed. Otherwise an earlier one is hidden."""
        from courses.models import ContentPlacement, Lecture
        title = 'Demo lecture: VStream player'
        lecture = self.tracked(Lecture, title=title)
        playable = self.vstream_playable
        if lecture is None:
            if not playable:
                return
            lecture = self.track(Lecture.objects.create(
                title=title, description='محاضرة تجريبية على مشغّل VStream المحلي.', video_source='VSTREAM',
                vstream_video=video, duration=13, duration_seconds=video.duration_seconds, created_by=self.author))
            course = next(c for c in self.courses if not c.price)
            ContentPlacement.objects.create(course=course, lecture=lecture, order=0, created_by=self.author)
        Lecture.objects.filter(pk=lecture.pk).update(video_source='VSTREAM', vstream_video=video, is_active=playable)

    @staticmethod
    def remove_vstream():
        """Local demos only: drop the rows of the demo library (fixed uuid below) and the demo webhook events. The models
        refuse delete() on purpose, so this uses the raw SQL delete; real libraries never have this uuid."""
        from vstream.models import VStreamUsageSnapshot, VStreamVideo, VStreamWebhookEvent
        library = '00000000-0000-4000-8000-00000000de30'
        from courses.models import Lecture
        # a raw delete skips SET_NULL: unlink the lectures that point at a demo video first
        Lecture.objects.filter(vstream_video__library_uuid=library).update(vstream_video=None, video_source='NONE')
        for model in (VStreamVideo, VStreamUsageSnapshot, VStreamWebhookEvent):
            model.objects.filter(library_uuid=library)._raw_delete(model.objects.db)

    def seed_devices(self):
        """Devices of a few students (signed feature `device_limit`): the academy's number is 3, the main student has a
        phone and a laptop (so a demo sign-in still fits) and was signed out automatically twice; one student has an own
        number. The demo's rows are rebuilt relative to now; a device that really signed in to the demo is left alone."""
        from devices.models import DeviceLimitSettings, StudentDevice, StudentDeviceLimit
        if not DeviceLimitSettings.objects.exists() or demo_ids(DeviceLimitSettings):
            row, _ = DeviceLimitSettings.objects.update_or_create(
                pk=1, defaults={'limit': 3, 'over_limit': DeviceLimitSettings.REPLACE})
            self.track(row)
        StudentDevice.objects.filter(user_id__in=demo_user_ids(), device_id__startswith='demo-device-').delete()
        approved = [u for u, _persona, _t, _p, status in self.students if status == 'approved'][:8]
        main = User.objects.get(phone_number=MAIN_STUDENT)
        rows = []

        def device(user, n, kind, since, seen, **removed):
            rows.append(StudentDevice(user=user, device_id=f'demo-device-{user.pk}-{n}', kind=kind, last_seen=seen,
                                      first_seen=self.now - timedelta(days=since), **removed))
        others = [u for u in approved if u.pk != main.pk]
        for k, user in enumerate([main] + others):
            device(user, 1, 'phone', 25 - k, self.now - timedelta(minutes=12 + 47 * k))
            if k % 2 == 0:
                device(user, 2, 'laptop', 18 - k, self.now - timedelta(days=1 + k, hours=3))
        for n, days in ((3, 4), (4, 11)):
            gone = self.now - timedelta(days=days)
            device(main, n, 'tablet', days + 6, gone - timedelta(hours=5), removed_at=gone,
                   removed_reason=StudentDevice.REPLACED)
        StudentDevice.objects.bulk_create(rows)
        StudentDeviceLimit.objects.update_or_create(user=others[0], defaults={'limit': 1})   # has one device
        self.stats['devices'] = len(rows)

    def seed_staff_activity(self):
        for k, (ph, _role, _name) in enumerate(STAFF):
            User.objects.filter(phone_number=ph, pk__in=demo_user_ids()).update(
                last_login=None if ph == INACTIVE_STAFF else self.now - timedelta(hours=2 + 7 * k),
                date_joined=self.start - timedelta(days=30 + k))

    # ── summary (never a password) ───────────────────────────────────────────
    def report(self):
        by_status, by_persona = defaultdict(int), defaultdict(int)
        for _u, persona, _t, _p, status in self.students:
            by_status[status] += 1
            if persona:
                by_persona[persona[0]] += 1
        w = self.stdout.write
        w(self.style.SUCCESS('\nDemo academy ready (idempotent: run it again on every demo refresh).'))
        w(f'  Students: {len(self.students)} {dict(by_status)}  personas: {dict(by_persona)}')
        w(f'  Activity ({self.days} days up to {timezone.localtime(self.now):%Y-%m-%d %H:%M}): {self.stats["sessions"]} '
          f'sessions, {self.stats["events"]} events, {self.stats["attempts"]} exam attempts ({self.stats["graded"]} '
          f'graded, {self.stats["pending_reviews"]} waiting for grading), {self.stats["notes"]} staff notes')
        w(f'  AI speaking: {self.stats["speaking"]} recordings (ready, pending, failed). To see the pages sign the feature '
          f'`ai_speaking` (with `exams`) and run the server with SPEAKING_DEMO=1: docs/LOCAL_DEMO_DATA.md')
        w(f'  VStream: {self.stats["vstream"]} demo videos, 30 days of usage (sign `vstream_video` to see them)')
        w(f'  Devices: {self.stats["devices"]} rows, 3 devices per student (sign `device_limit` to see them)')
        w(f'  Orders: paid {self.stats["orders_paid"]}, pending {self.stats["orders_pending"]}, '
          f'cancelled {self.stats["orders_cancelled"]}')
        if self.password is None:
            w(self.style.WARNING('  Demo logins have NO usable password: set DEMO_PASSWORD or DEMO_PASSWORD_FILE '
                                 '(or --password-file) and run again.'))
        else:
            w(f'  Password of every demo login: from {self.password_source} (never printed)')
        w('\n  Staff logins')
        for role, users in self.staff.items():
            for u in users:
                w(f'    {role:<16} {u.phone_number}' + ('   (deactivated)' if u.phone_number == INACTIVE_STAFF else ''))
        sample = {'main student': MAIN_STUDENT}
        for u, persona, _track, _p, status in self.students:
            sample.setdefault(persona[0] if persona else status, u.phone_number)
        w('\n  Student logins (one per persona / status)')
        for key, ph in sample.items():
            w(f'    {key:<16} {ph}')
        w(f'\n  Parent login: {MAIN_PARENT} (the main student\'s father)')
        w('  Check every page and tab:  python manage.py seed_coverage')
        w('  Remove everything with:    python manage.py seed_demo --remove\n')
