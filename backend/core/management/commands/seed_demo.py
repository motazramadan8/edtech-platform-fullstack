"""A complete, realistic demo academy that exercises every platform feature.

    python manage.py seed_demo             # create (refuses if demo data already exists)
    python manage.py seed_demo --reset     # remove the previous demo data, then create it again
    python manage.py seed_demo --remove    # remove ONLY the demo data
    python manage.py seed_demo --days 90   # length of the simulated history (default 60)

Every row it creates is listed in core.DemoRecord, so --remove deletes exactly the demo data and
never touches real rows. Refuses to run with DEBUG=False unless --allow-production is given.

What it builds
  * staff for every role (Administrator, Content Manager, 2 Teachers, Student Affairs, Sales)
  * 3 courses (paid with audience rules, paid for everyone, free) with nested modules, YouTube
    lectures, PDF notes, a topic-tagged question bank reused across quizzes and exams (MCQ,
    multi-select, true/false, short answer)
  * ~45 students on all three tracks, in every state (approved, pending, rejected, suspended),
    with auto-created parent accounts
  * orders (paid / pending / cancelled), enrollments (purchase / free / admin grant), carts
  * N days of activity per student persona: sessions, page views, lecture opens, video
    play/pause/complete with watch time, idle & tab switches, quiz/exam submissions, teacher
    grading with feedback (some left pending), teacher notes, and rule violations
    (download program, ad blocker, screenshots, dev tools, copying)
"""
import io
import random
import uuid
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.contrib.contenttypes.models import ContentType
from django.core.files.base import ContentFile
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import ProtectedError
from django.utils import timezone

from core.models import DemoRecord

User = get_user_model()
PASSWORD = 'Demo@12345'
YOUTUBE_IDS = ['jNQXAC9IVRw', 'dQw4w9WgXcQ']  # placeholders — replace with your own lecture videos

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
]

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
ROLES = [('Administrator', 'مدير الأكاديمية'), ('Content Manager', 'مسؤول المحتوى'), ('Teacher', 'أ. منى عبد الرحمن'),
         ('Teacher', 'Mr. Kareem Adel'), ('Student Affairs', 'شؤون الطلاب'), ('Sales', 'المبيعات')]
HOURS = [8, 9, 10, 14, 15, 16, 16, 17, 17, 18, 19, 19, 20, 20, 21, 21, 21, 22, 22, 23]  # evening-heavy


def png_bytes():
    from PIL import Image
    buf = io.BytesIO()
    Image.new('RGB', (8, 8), (40, 90, 160)).save(buf, format='PNG')
    return buf.getvalue()


PDF = (b'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj '
       b'3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')


class Command(BaseCommand):
    help = 'Create (or --remove) a complete demo academy that shows every platform feature.'

    def add_arguments(self, parser):
        parser.add_argument('--remove', action='store_true', help='Delete only the demo data.')
        parser.add_argument('--reset', action='store_true', help='Remove existing demo data, then seed again.')
        parser.add_argument('--days', type=int, default=60, help='Days of simulated history (default 60).')
        parser.add_argument('--seed', type=int, default=2026, help='Random seed (same seed = same data).')
        parser.add_argument('--allow-production', action='store_true', help='Allow running with DEBUG=False.')

    # ── entry ────────────────────────────────────────────────────────────────
    def handle(self, *args, **o):
        if not settings.DEBUG and not o['allow_production']:
            raise CommandError('DEBUG is False. Demo data is meant for dev/staging; pass --allow-production to force.')
        if o['remove'] or o['reset']:
            self.remove()
            if o['remove']:
                return
        if DemoRecord.objects.exists():
            raise CommandError('Demo data already exists. Use --reset to recreate it or --remove to delete it.')
        self.rng = random.Random(o['seed'])
        self.now = timezone.now()
        self.days = max(14, min(o['days'], 365))
        self.start = self.now - timedelta(days=self.days)
        self.png = png_bytes()
        call_command('seed_choices', verbosity=0)
        call_command('setup_roles', verbosity=0)
        with transaction.atomic():
            self.seed_staff()
            self.seed_content()
            self.seed_students()
            self.seed_commerce()
        self.simulate_activity()  # many rows: separate transactions per student keep memory low
        self.report()

    # ── registry ─────────────────────────────────────────────────────────────
    def track(self, obj):
        DemoRecord.objects.get_or_create(content_type=ContentType.objects.get_for_model(type(obj)), object_id=obj.pk)
        return obj

    def remove(self):
        from courses.models import (
            Assessment, ContentPlacement, Course, CourseModule, Document, Lecture, Question, QuestionTopic,
        )
        ids = defaultdict(set)
        for ct_id, oid in DemoRecord.objects.values_list('content_type_id', 'object_id'):
            ids[ContentType.objects.get_for_id(ct_id).model_class()].add(oid)
        if not ids:
            self.stdout.write('No demo data found.')
            return
        storage_files = []
        users = User.objects.filter(pk__in=ids[User])
        for u in users.select_related('student_profile', 'ig_student_profile'):
            for prof in (getattr(u, 'student_profile', None), getattr(u, 'ig_student_profile', None)):
                if prof is not None:
                    storage_files += [f for f in (prof.birth_certificate, prof.national_id_card) if f]
        storage_files += [d.file for d in Document.objects.filter(pk__in=ids[Document]) if d.file]
        with transaction.atomic():
            n_users = users.count()
            users.delete()  # cascades: profiles, attempts, sessions, events, progress, orders, enrollments, notes
            from django.db.models import Q as Qx
            ContentPlacement.objects.filter(
                Qx(course_id__in=ids[Course]) | Qx(parent_module_id__in=ids[CourseModule])
                | Qx(module_id__in=ids[CourseModule]) | Qx(lecture_id__in=ids[Lecture])
                | Qx(document_id__in=ids[Document]) | Qx(assessment_id__in=ids[Assessment])).delete()
            blocked = []
            for model in (Assessment, Lecture, Document, CourseModule, Question, QuestionTopic, Course):
                try:
                    model.objects.filter(pk__in=ids[model]).delete()
                except ProtectedError as exc:
                    blocked.append(f'{model.__name__}: {exc.args[0]}')
            DemoRecord.objects.all().delete()
        for f in storage_files:
            try:
                f.storage.delete(f.name)
            except Exception:  # noqa: BLE001 - best effort file cleanup
                pass
        self.stdout.write(self.style.SUCCESS(f'Removed demo data ({n_users} users and their activity, '
                                             f'{len(ids[Course])} courses, {len(ids[Question])} questions).'))
        for b in blocked:
            self.stdout.write(self.style.WARNING(f'Kept (used by real data): {b}'))

    # ── staff ────────────────────────────────────────────────────────────────
    def seed_staff(self):
        self.staff = {}
        for i, (role, name) in enumerate(ROLES, 1):
            user = User.objects.create_user(f'0155900{i:04d}', PASSWORD, user_type='ADMIN', is_staff=True,
                                            full_name=f'{name} (Demo)')
            user.groups.add(Group.objects.get(name=role))
            self.track(user)
            self.staff.setdefault(role, []).append(user)
        self.admin = self.staff['Administrator'][0]
        self.teachers = self.staff['Teacher']

    # ── content ──────────────────────────────────────────────────────────────
    def seed_content(self):
        from courses.models import (
            Assessment, AssessmentQuestion, ContentPlacement, Course, CourseAudience, CourseModule, Document, Lecture,
            Question, QuestionChoice, QuestionTopic,
        )
        from settings_app.models import EducationSystem, EnglishLevel
        self.system = EducationSystem.objects.order_by('id').first()
        author = self.staff['Content Manager'][0]
        self.bank = {}
        for topic_name, items in Q.items():
            topic, created = QuestionTopic.objects.get_or_create(name=topic_name, defaults={'name_ar': TOPIC_AR.get(topic_name, '')})
            if created:
                self.track(topic)
            qs = []
            for item in items:
                qtype, text = item[0], item[1]
                q = self.track(Question.objects.create(question_type=qtype, text=text, topic=topic,
                                                       difficulty=item[-1], created_by=self.rng.choice(self.teachers)))
                if qtype != 'SHORT_ANSWER':
                    for order, (ctext, correct) in enumerate(item[2]):
                        QuestionChoice.objects.create(question=q, text=ctext, is_correct=bool(correct), order=order)
                qs.append(q)
            self.bank[topic_name] = qs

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

        level = EnglishLevel.objects.order_by('id').first()
        self.courses = []
        self.syllabus = {}  # course_id -> ordered [('lecture', obj, minutes) | ('document', obj) | ('quiz', obj)]
        for ci, spec in enumerate(COURSES):
            course = self.track(Course.objects.create(
                title=spec['title'], description=spec['description'], price=Decimal(spec['price']),
                is_for_all_systems=spec['audience_grade'] is None, english_level=level, order=ci, created_by=author))
            if spec['audience_grade']:
                CourseAudience.objects.create(course=course, education_system=self.system,
                                              academic_grade=spec['audience_grade'])
            items = []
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
                            lec = lecture(ltitle, self.rng.randint(12, 35))
                            place(lec, parent=sub, order=li)
                            items.append(('lecture', lec))
                    else:
                        lec = lecture(child, self.rng.randint(10, 30))
                        place(lec, parent=mod, order=order)
                        order += 1
                        items.append(('lecture', lec))
                if has_pdf:
                    doc = Document(title=f'ملخص {mtitle} (PDF)', description='ملخص القواعد مع تمارين.', created_by=author,
                                   content_type='application/pdf', file_size=len(PDF))
                    doc.file.save(f'demo_{uuid.uuid4().hex[:8]}.pdf', ContentFile(PDF), save=False)
                    doc.save()
                    self.track(doc)
                    place(doc, parent=mod, order=order)
                    order += 1
                    items.append(('document', doc))
                pool = [q for q in self.bank[topic_name] if not (q.question_type == 'SHORT_ANSWER' and topic_name == 'Writing')]
                a = quiz(f'Quiz: {mtitle}', pool[:6])
                place(a, parent=mod, order=order)
                items.append(('quiz', a))
            if spec['final_exam']:
                title, topics = spec['final_exam']
                questions = []
                for tname in topics:
                    picks = self.bank[tname]
                    questions += picks if tname == 'Writing' else self.rng.sample(picks, min(3, len(picks)))
                exam = quiz(title, questions, kind='EXAM', time_limit=60)
                place(exam, course=course, order=len(spec['modules']))
                items.append(('quiz', exam))
            self.courses.append(course)
            self.syllabus[course.pk] = items

    # ── students ─────────────────────────────────────────────────────────────
    def _names(self, gender):
        first = self.rng.choice(FIRST_M if gender == 'M' else FIRST_F)
        return first, self.rng.choice(FIRST_M), self.rng.choice(FIRST_M), self.rng.choice(LAST)

    def _joined(self, persona):
        lo, _hi = persona[4]
        start_frac = max(0.0, lo - 0.05) if lo > 0 else self.rng.uniform(0, 0.15)
        return self.start + timedelta(days=self.days * start_frac, hours=self.rng.randint(8, 22))

    def seed_students(self):
        from settings_app.models import ContactTimeSlot, EnglishLevel, Governorate, Nationality
        from students.models import AdultLearner, GeneralSecondaryStudent, IGStudent
        from students.services import approve_student, reject_student, suspend_student
        egypt = Nationality.objects.filter(name_ar__contains='مصر').first() or Nationality.objects.first()
        govs = list(Governorate.objects.all()[:8]) or [Governorate.objects.first()]
        slot = ContactTimeSlot.objects.first()
        levels = list(EnglishLevel.objects.all())
        self.students = []  # (user, persona, track)
        weights = [p[1] for p in PERSONAS]

        def png(name):
            return ContentFile(self.png, name=f'{name}_{uuid.uuid4().hex[:8]}.png')

        n = 0

        def new_user(track):
            nonlocal n
            n += 1
            user = User.objects.create_user(f'0155000{n:04d}', PASSWORD, user_type='STUDENT', student_type=track)
            return self.track(user)

        # School (with parents), IG, Adult
        plan = [('SCHOOL', 34), ('IG', 6), ('ADULT', 6)]
        for track, count in plan:
            for i in range(count):
                persona = self.rng.choices(PERSONAS, weights)[0]
                gender = self.rng.choice('MF')
                f, s, t, last = self._names(gender)
                user = new_user(track)
                joined = self._joined(persona)
                common = dict(user=user, first_name=f, last_name=last, age=self.rng.randint(15, 18), nationality=egypt)
                if track == 'SCHOOL':
                    prof = GeneralSecondaryStudent.objects.create(
                        **common, second_name=s, third_name=t, gender=gender, governorate=self.rng.choice(govs),
                        academic_grade=self.rng.choice('3332'), education_system=self.system,
                        school_name=self.rng.choice(SCHOOLS), personal_phone=user.phone_number,
                        father_phone=f'0155100{n:04d}', mother_phone=f'0155200{n:04d}',
                        email=f'student{n}@demo.captain-english.test', guardian_occupation=self.rng.choice(['مهندس', 'طبيب', 'محاسب', 'معلم']),
                        preferred_contact_day=self.rng.choice(['sun', 'mon', 'tue', 'wed', 'thu']), preferred_contact_time=slot,
                        birth_certificate=png('birth'), national_id_card=png('nid'))
                    for link in prof.parent_links.select_related('parent'):
                        self.track(link.parent)
                elif track == 'IG':
                    prof = IGStudent.objects.create(**common, second_name=s, third_name=t, whatsapp_number=user.phone_number,
                                                    birth_certificate=png('birth'), national_id_card=png('nid'))
                else:
                    common['age'] = self.rng.randint(20, 40)
                    prof = AdultLearner.objects.create(
                        **common, gender=gender, governorate=self.rng.choice(govs), phone_number=user.phone_number,
                        whatsapp_number=user.phone_number, email=f'adult{n}@demo.captain-english.test',
                        preferred_contact_time=slot, preferred_contact_day='sat',
                        current_english_level=self.rng.choice(levels), learning_goal='تحسين المحادثة والكتابة للعمل',
                        occupation=self.rng.choice(['محاسب', 'مهندس', 'صيدلي', 'مصمم']))
                # status mix: a few pending / rejected / suspended, the rest approved
                status = 'approved'
                if i in (count - 1, count - 2) and track == 'SCHOOL':
                    status = 'pending'
                elif i == count - 1:
                    status = 'pending'
                elif i == count - 3 and track == 'SCHOOL':
                    status = 'rejected'
                elif i == count - 4 and track == 'SCHOOL':
                    status = 'suspended'
                if status in ('approved', 'suspended'):
                    approve_student(prof, self.admin)
                if status == 'rejected':
                    reject_student(prof)
                if status == 'suspended':
                    suspend_student(prof, self.admin, 'مشاركة حسابه مع طالب آخر (بيانات تجريبية)')
                User.objects.filter(pk=user.pk).update(date_joined=joined)
                type(prof).objects.filter(pk=prof.pk).update(created_at=joined,
                                                             approved_at=joined + timedelta(hours=6) if status != 'pending' else None)
                user.date_joined = joined
                self.students.append((user, persona if status == 'approved' else None, track, prof, status))

    # ── commerce ─────────────────────────────────────────────────────────────
    def seed_commerce(self):
        from payments.choices import ORDER_STATUS_CANCELLED, ORDER_STATUS_PENDING
        from payments.models import Cart, CartItem, Enrollment, Order, OrderItem
        paid_a, paid_b, free = self.courses
        methods = ['DUMMY_CARD', 'DUMMY_WALLET', 'INSTAPAY']
        self.enrolled = defaultdict(list)  # user_id -> [(course, enrolled_at)]
        for user, persona, track, prof, status in self.students:
            if status != 'approved':
                if status == 'pending' and self.rng.random() < 0.6:  # pending students already tried to buy
                    cart = Cart.objects.create(user=user)
                    CartItem.objects.create(cart=cart, course=paid_a if track == 'SCHOOL' else paid_b)
                continue
            when = user.date_joined + timedelta(hours=self.rng.randint(2, 48))
            wanted = [free]
            if track == 'SCHOOL' and getattr(prof, 'academic_grade', '') == '3':
                wanted.append(paid_a)
            if self.rng.random() < (0.75 if persona[0] in ('star', 'steady') else 0.45):
                wanted.append(paid_b)
            paid = [c for c in wanted if c.price > 0]
            if paid:
                order = Order.objects.create(user=user, payment_method=self.rng.choice(methods),
                                             total_amount=sum(c.price for c in paid))
                for c in paid:
                    OrderItem.objects.create(order=order, course=c, title=c.title, price=c.price)
                order.mark_paid()
                Order.objects.filter(pk=order.pk).update(created_at=when, paid_at=when + timedelta(hours=3))
                self.track(order)
            Enrollment.objects.get_or_create(user=user, course=free, defaults={'source': 'FREE'})
            Enrollment.objects.filter(user=user).update(created_at=when + timedelta(hours=3))
            for c in wanted:
                self.enrolled[user.pk].append((c, when + timedelta(hours=3)))
            # some extra pending / cancelled orders for the Orders page
            extra = self.rng.random()
            if extra < 0.12 and paid_b not in wanted:
                o = Order.objects.create(user=user, payment_method='INSTAPAY', total_amount=paid_b.price,
                                         status=ORDER_STATUS_PENDING)
                OrderItem.objects.create(order=o, course=paid_b, title=paid_b.title, price=paid_b.price)
            elif extra < 0.18:
                o = Order.objects.create(user=user, payment_method='DUMMY_CARD', total_amount=paid_b.price,
                                         status=ORDER_STATUS_CANCELLED)
                OrderItem.objects.create(order=o, course=paid_b, title=paid_b.title, price=paid_b.price)
                Order.objects.filter(pk=o.pk).update(created_at=when - timedelta(days=1))
        # an admin-granted license (scholarship)
        lucky = next((u for u, p, t, _, s in self.students if s == 'approved' and t == 'IG'), None)
        if lucky and not Enrollment.objects.filter(user=lucky, course=paid_a).exists():
            Enrollment.objects.create(user=lucky, course=paid_a, source='ADMIN')
            self.enrolled[lucky.pk].append((paid_a, lucky.date_joined + timedelta(days=1)))

    # ── activity ─────────────────────────────────────────────────────────────
    def simulate_activity(self):
        self.stats = defaultdict(int)
        for user, persona, track, prof, status in self.students:
            if persona is None:
                continue
            with transaction.atomic():
                self._simulate_student(user, persona)
        self._teacher_notes()

    def _simulate_student(self, user, persona):
        from courses.grading import apply_review, submit_attempt
        from courses.models import AssessmentAttempt, LectureProgress
        from tracking.models import BehaviorEvent, BehaviorSession
        name, _share, skill, p_active, (lo, hi) = persona
        rng = self.rng
        win_start = max(user.date_joined, self.start + timedelta(days=self.days * lo))
        win_end = self.start + timedelta(days=self.days * hi)
        pointers = {c.pk: 0 for c, _ in self.enrolled.get(user.pk, [])}
        course_by_id = {c.pk: c for c, _ in self.enrolled.get(user.pk, [])}
        events, attempts_to_date, progress_dates = [], [], {}
        ua = rng.choice(['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) Safari/605.1',
                         'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile'])
        day = win_start
        while day < min(win_end, self.now - timedelta(hours=3)):
            if rng.random() < p_active:
                start = day.replace(hour=rng.choice(HOURS), minute=rng.randint(0, 59))
                if start > self.now - timedelta(hours=2):
                    break
                length = rng.randint(8, 75)
                key = f'demo-{user.pk}-{uuid.uuid4().hex[:10]}'
                sess = BehaviorSession.objects.create(user=user, session_id=key, user_agent=ua, ip_address='10.0.0.1')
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
                        # finished: occasional revision of an earlier lecture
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
                        self._open_lecture(user, cid, obj.pk, t, progress_dates)
                        total = obj.duration_seconds or 900
                        frac = min(1.0, max(0.1, rng.gauss(0.55 + skill * 0.45, 0.2)))
                        watched = int(total * frac)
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
                        self.stats['video_events'] += 3
                    elif kind == 'document':
                        path = f'/courses/{cid}/documents/{obj.pk}'
                        ev('page_view', path, {'path': path})
                        views += 1
                        t += timedelta(minutes=rng.randint(2, 8))
                    else:  # quiz / exam
                        path = f'/courses/{cid}/assessments/{obj.pk}'
                        ev('page_view', path, {'path': path})
                        is_exam = obj.assessment_type == 'EXAM'
                        ev('exam_start' if is_exam else 'quiz_start', path, {'assessment_id': obj.pk, 'title': obj.title})
                        minutes = rng.randint(6, 14) if not is_exam else rng.randint(25, 55)
                        answers = self._answers(obj, skill)
                        attempt, _ = submit_attempt(user=user, assessment=obj, course=course_by_id[cid],
                                                    data={'answers': answers, 'duration_seconds': minutes * 60})
                        t += timedelta(minutes=minutes)
                        AssessmentAttempt.objects.filter(pk=attempt.pk).update(submitted_at=t)
                        ev('exam_submit' if is_exam else 'quiz_submit', path,
                           {'assessment_id': obj.pk, 'title': obj.title, 'duration': minutes * 60})
                        attempts_to_date.append((attempt.pk, t, skill))
                        # weaker students sometimes retake a quiz
                        if not is_exam and skill < 0.6 and rng.random() < 0.3:
                            pointers[cid] -= 1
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
        for lid_key, (first, last, count) in progress_dates.items():
            LectureProgress.objects.filter(pk=lid_key).update(first_opened_at=first, last_opened_at=last, open_count=count)
        if attempts_to_date:
            last_login = max(t for _, t, _ in attempts_to_date)
            User.objects.filter(pk=user.pk).update(last_login=last_login)
        # teachers grade most written answers older than ~2 days; recent ones stay in the queue
        for attempt_id, when, sk in attempts_to_date:
            attempt = AssessmentAttempt.objects.get(pk=attempt_id)
            self.stats['attempts'] += 1
            if attempt.review_status != AssessmentAttempt.REVIEW_PENDING:
                continue
            if when > self.now - timedelta(days=2) or self.rng.random() < 0.25:
                self.stats['pending_reviews'] += 1
                continue
            teacher = self.rng.choice(self.teachers)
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
            apply_review(attempt, teacher, {'answers': items, 'feedback': overall, 'finalize': True})
            AssessmentAttempt.objects.filter(pk=attempt_id).update(
                reviewed_at=when + timedelta(hours=self.rng.randint(5, 40)))
            self.stats['graded'] += 1

    def _open_lecture(self, user, course_id, lecture_id, at, cache):
        from courses.models import LectureProgress
        row, created = LectureProgress.objects.get_or_create(user=user, course_id=course_id, lecture_id=lecture_id,
                                                              defaults={'last_opened_at': at})
        first, last, count = cache.get(row.pk, (at, at, 0))
        cache[row.pk] = (min(first, at), max(last, at), count + 1)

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

    def _teacher_notes(self):
        from settings_app.models import NoteCategory
        from students.models import StudentNote
        affairs = self.staff['Student Affairs'][0]
        cats = {c.name_en.upper().replace(' CONTACT', '').replace('BEHAVIOUR', 'BEHAVIOR'): c
                for c in NoteCategory.objects.all()}
        texts = {
            'struggling': [('ACADEMIC', 'ضعيف في الأزمنة المركبة — تم إرسال ورقة تدريبات إضافية.'),
                           ('PARENT', 'تم التواصل مع ولي الأمر لمتابعة المذاكرة اليومية.')],
            'dropped': [('PARENT', 'لم يدخل المنصة منذ فترة — اتصلنا بولي الأمر ولم يرد، سنعاود الاتصال.')],
            'rule_breaker': [('BEHAVIOR', 'تم رصد محاولات تحميل وتصوير للمحاضرات — تم إنذار الطالب.'),
                             ('PARENT', 'تم إبلاغ ولي الأمر بالمخالفات وسياسة المنصة.')],
            'star': [('ACADEMIC', 'Excellent level — suggested for the advanced writing group.')],
        }
        for user, persona, track, prof, status in self.students:
            if persona is None or persona[0] not in texts:
                continue
            for i, (cat, body) in enumerate(texts[persona[0]]):
                author = affairs if cat == 'PARENT' else self.rng.choice(self.teachers)
                note = StudentNote.objects.create(student=user, author=author, category=cats.get(cat), body=body)
                StudentNote.objects.filter(pk=note.pk).update(created_at=self.now - timedelta(days=self.rng.randint(1, 20) + i))
                self.stats['notes'] += 1

    # ── summary ──────────────────────────────────────────────────────────────
    def report(self):
        by_status = defaultdict(int)
        by_persona = defaultdict(int)
        for _u, persona, _t, _p, status in self.students:
            by_status[status] += 1
            if persona:
                by_persona[persona[0]] += 1
        w = self.stdout.write
        w(self.style.SUCCESS('\nDemo academy created.'))
        w(f'  Students: {len(self.students)} {dict(by_status)}  personas: {dict(by_persona)}')
        w(f'  Activity ({self.days} days): {self.stats["sessions"]} sessions, {self.stats["events"]} events, '
          f'{self.stats["attempts"]} exam attempts ({self.stats["graded"]} graded, {self.stats["pending_reviews"]} '
          f'waiting for grading), {self.stats["notes"]} teacher notes')
        w('\n  Staff logins (password for all demo accounts: ' + PASSWORD + ')')
        for role, users in self.staff.items():
            for u in users:
                w(f'    {role:<16} {u.phone_number}   {u.full_name}')
        sample = {}
        for u, persona, track, _p, status in self.students:
            key = persona[0] if persona else status
            sample.setdefault(key, u.phone_number)
        w('\n  Student logins (one per persona / status):')
        for key, phone in sample.items():
            w(f'    {key:<16} {phone}')
        first_school = next((p for _u, _pe, t, p, s in self.students if t == 'SCHOOL' and s == 'approved'), None)
        if first_school:
            w(f'\n  Parent login: {first_school.father_phone} (password = the same phone number)')
        w('\n  Remove everything with:  python manage.py seed_demo --remove\n')
