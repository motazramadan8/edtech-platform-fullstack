"""Shared test fixtures (plain factories — no extra dependency)."""
import io
import time
from datetime import timedelta
from decimal import Decimal
from unittest import mock

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from courses.models import (
    Assessment, AssessmentQuestion, ContentPlacement, Course, CourseAudience, CourseModule, Document, Lecture,
    Question, QuestionChoice,
)
from settings_app.models import ContactTimeSlot, EducationSystem, Governorate, Nationality

User = get_user_model()
STRONG_PASSWORD = 'Str0ng-Passw0rd!'


def png_bytes():
    from PIL import Image
    buf = io.BytesIO()
    Image.new('RGB', (4, 4), 'red').save(buf, format='PNG')
    return buf.getvalue()


def image_upload(name='doc.png'):
    return SimpleUploadedFile(name, png_bytes(), content_type='image/png')


def pdf_upload(name='notes.pdf'):
    return SimpleUploadedFile(name, b'%PDF-1.4\n%test\n', content_type='application/pdf')


class Factory:
    counter = 0

    @classmethod
    def phone(cls):
        cls.counter += 1
        return f'010{cls.counter:08d}'

    @classmethod
    def lookups(cls):
        nat, _ = Nationality.objects.get_or_create(name_ar='مصرية', defaults={'name_en': 'Egyptian'})
        gov, _ = Governorate.objects.get_or_create(name_ar='القاهرة', defaults={'name_en': 'Cairo'})
        system, _ = EducationSystem.objects.get_or_create(name_ar='ثانوي عام', defaults={'name_en': 'General'})
        other, _ = EducationSystem.objects.get_or_create(name_ar='أزهري', defaults={'name_en': 'Azhari'})
        slot, _ = ContactTimeSlot.objects.get_or_create(label_ar='صباحاً', defaults={'label_en': 'Morning'})
        return {'nationality': nat, 'governorate': gov, 'system': system, 'other_system': other, 'slot': slot}

    @classmethod
    def staff(cls, *, superuser=False, roles=()):
        user = User.objects.create_user(phone_number=cls.phone(), password=STRONG_PASSWORD, is_staff=True,
                                        is_superuser=superuser, user_type='ADMIN')
        for role in roles:
            from accounts.roles import apply_roles
            if not Group.objects.filter(name=role).exists():
                apply_roles()
            user.groups.add(Group.objects.get(name=role))
        return user

    @classmethod
    def school_student(cls, *, approved=True, grade='3', system=None, father_phone=None):
        from students.models import GeneralSecondaryStudent
        lk = cls.lookups()
        phone = cls.phone()
        user = User.objects.create_user(phone_number=phone, password=STRONG_PASSWORD, user_type='STUDENT',
                                        student_type='SCHOOL')
        GeneralSecondaryStudent.objects.create(
            user=user, first_name='Ali', second_name='M', third_name='A', last_name='Hassan', age=17,
            gender='M', nationality=lk['nationality'], governorate=lk['governorate'], academic_grade=grade,
            education_system=system or lk['system'], school_name='School', personal_phone=phone,
            father_phone=father_phone or cls.phone(), mother_phone=cls.phone(), guardian_occupation='x',
            preferred_contact_day='sun', preferred_contact_time=lk['slot'],
            birth_certificate=image_upload(), national_id_card=image_upload(), is_approved=approved,
        )
        return user

    @classmethod
    def course(cls, *, price='0', active=True, all_systems=True, title='Course'):
        return Course.objects.create(title=title, price=Decimal(price), is_active=active,
                                     is_for_all_systems=all_systems)

    @classmethod
    def module(cls, title='Module', **kw):
        return CourseModule.objects.create(title=title, **kw)

    @classmethod
    def lecture(cls, title='Lecture', **kw):
        kw.setdefault('video_source', 'EXTERNAL')
        kw.setdefault('video_url', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
        kw.setdefault('video_provider', 'YOUTUBE')
        kw.setdefault('external_video_id', 'dQw4w9WgXcQ')
        return Lecture.objects.create(title=title, **kw)

    @classmethod
    def document(cls, title='Doc'):
        return Document.objects.create(title=title, file=pdf_upload())

    @classmethod
    def question(cls, qtype='MCQ', correct=(0,), n_choices=3, text='Q?'):
        q = Question.objects.create(question_type=qtype, text=text)
        if qtype != 'SHORT_ANSWER':
            for i in range(n_choices):
                QuestionChoice.objects.create(question=q, text=f'c{i}', is_correct=i in correct, order=i)
        return q

    @classmethod
    def assessment(cls, questions_with_marks=(), title='Quiz'):
        a = Assessment.objects.create(title=title, assessment_type='QUIZ')
        for i, (q, marks) in enumerate(questions_with_marks):
            AssessmentQuestion.objects.create(assessment=a, question=q, marks=Decimal(str(marks)), order=i)
        return a

    @staticmethod
    def place(entity, *, course=None, module=None, order=0):
        kind = {CourseModule: 'module', Lecture: 'lecture', Document: 'document', Assessment: 'assessment'}[
            type(entity)]
        return ContentPlacement.objects.create(course=course, parent_module=module, order=order, **{kind: entity})

    @staticmethod
    def audience(course, system, grade=''):
        return CourseAudience.objects.create(course=course, education_system=system, academic_grade=grade)


def pin_clock_to_noon(test):
    """Run the rest of `test` (setUp and/or body) at today's local noon, the clock still advancing in real time.

    For tests that compare against "today", this week or this month: a run that crosses local midnight between
    making the rows and asking for the figures otherwise sees them in yesterday's bucket (the PR 186 flake). The
    clock keeps moving because a frozen one would leave rows stamped at exactly `now` out of `[since, now)` windows.
    """
    noon = timezone.localtime().replace(hour=12, minute=0, second=0, microsecond=0)
    started = time.monotonic()
    patcher = mock.patch('django.utils.timezone.now', lambda: noon + timedelta(seconds=time.monotonic() - started))
    patcher.start()
    test.addCleanup(patcher.stop)


class BaseAPITest(APITestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()

    def auth(self, user):
        self.client.force_authenticate(user=user)
        return self.client
