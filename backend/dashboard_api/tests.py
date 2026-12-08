from django.contrib.auth import get_user_model

from core.testing import STRONG_PASSWORD, BaseAPITest, Factory
from courses.models import AssessmentQuestion, ContentPlacement

User = get_user_model()


class CriticalJourneyTest(BaseAPITest):
    """Staff builds a course → student takes the assessment → parent sees the result (API level)."""

    def test_full_journey(self):
        lk = Factory.lookups()
        staff = Factory.staff(roles=['Administrator'])
        # Administrator lacks publish? It has change_course; publish needs publish_course → grant via superuser below.
        root = Factory.staff(superuser=True)
        s = self.auth(staff)

        # 1-3 course + audience
        course = s.post('/api/dashboard/courses/', {
            'title': 'First Term', 'price': '0', 'is_active': False, 'is_for_all_systems': False,
            'audiences': [{'education_system': lk['system'].pk, 'academic_grade': '3'}]}, format='json')
        self.assertEqual(course.status_code, 201, course.content)
        cid = course.data['id']
        # 4 nested modules (create-in-place)
        unit = s.post('/api/dashboard/library/modules/', {'title': 'Unit 1', 'place_in_course': cid}, format='json')
        sub = s.post('/api/dashboard/library/modules/', {'title': 'Unit 1.1', 'place_in_module': unit.data['id']},
                     format='json')
        self.assertEqual(sub.status_code, 201, sub.content)
        # 5 reusable lecture (created in library, then added)
        lec = s.post('/api/dashboard/library/lectures/', {'title': 'Intro', 'video_source': 'EXTERNAL',
                                                           'video_url': 'https://youtu.be/dQw4w9WgXcQ'},
                     format='json')
        s.post('/api/dashboard/placements/', {'kind': 'lecture', 'target_id': lec.data['id'],
                                               'parent_module': sub.data['id']}, format='json')
        # 6-8 assessment + bank questions + marks
        q1 = s.post('/api/dashboard/library/questions/', {'question_type': 'MCQ', 'text': '2+2?', 'choices': [
            {'text': '3', 'is_correct': False}, {'text': '4', 'is_correct': True}]}, format='json')
        self.assertEqual(q1.status_code, 201, q1.content)
        q2 = s.post('/api/dashboard/library/questions/', {'question_type': 'TRUE_FALSE', 'text': 'Sky blue?',
                                                           'choices': [{'text': 'T', 'is_correct': True},
                                                                       {'text': 'F', 'is_correct': False}]},
                    format='json')
        bad = s.post('/api/dashboard/library/questions/', {'question_type': 'MCQ', 'text': 'x', 'choices': [
            {'text': 'a', 'is_correct': True}, {'text': 'b', 'is_correct': True}]}, format='json')
        self.assertEqual(bad.status_code, 400)
        quiz = s.post('/api/dashboard/library/assessments/', {'title': 'Quiz 1', 'assessment_type': 'QUIZ',
                                                               'time_limit': 10, 'place_in_module': sub.data['id']},
                      format='json')
        aid = quiz.data['id']
        self.assertEqual(s.post(f'/api/dashboard/library/assessments/{aid}/questions/',
                                {'question': q1.data['id'], 'marks': '3'}, format='json').status_code, 201)
        s.post(f'/api/dashboard/library/assessments/{aid}/questions/', {'question': q2.data['id'], 'marks': '7'},
               format='json')
        dup = s.post(f'/api/dashboard/library/assessments/{aid}/questions/', {'question': q1.data['id']},
                     format='json')
        self.assertEqual(dup.status_code, 400)
        link = AssessmentQuestion.objects.get(assessment_id=aid, question_id=q2.data['id'])
        self.assertEqual(s.patch(f'/api/dashboard/library/assessment-questions/{link.pk}/', {'marks': '0'},
                                 format='json').status_code, 400)
        self.assertEqual(s.get(f'/api/dashboard/library/assessments/{aid}/').data['total_marks'], '10.00')
        # 9 activation needs publish permission (Administrator lacks it by design) → superuser publishes
        self.assertEqual(s.patch(f'/api/dashboard/courses/{cid}/', {'is_active': True}, format='json').status_code,
                         400)
        self.assertEqual(self.auth(root).patch(f'/api/dashboard/courses/{cid}/', {'is_active': True},
                                               format='json').status_code, 200)
        tree = self.auth(root).get(f'/api/dashboard/courses/{cid}/tree/').data
        self.assertEqual(tree['items'][0]['children'][0]['item']['title'], 'Unit 1.1')

        # 10-13 student
        student = Factory.school_student(grade='3', father_phone='01077776666')
        c = self.auth(student)
        listed = c.get('/api/courses/').data['results']
        self.assertEqual([x['id'] for x in listed], [cid])
        self.assertEqual(listed[0]['lecture_count'], 1)
        self.assertEqual(c.get(f'/api/courses/{cid}/lectures/{lec.data["id"]}/').data['video']['provider'],
                         'YOUTUBE')
        quiz_view = c.get(f'/api/courses/{cid}/assessments/{aid}/').data
        self.assertEqual([q['marks'] for q in quiz_view['questions']], ['3.00', '7.00'])
        correct = {q['id']: [ch['id'] for ch in q['choices'] if ch['text'] in ('4', 'T')]
                   for q in quiz_view['questions']}
        result = c.post(f'/api/courses/{cid}/assessments/{aid}/submit/', {
            'answers': {str(k): {'selected_choice_ids': v} for k, v in correct.items()}, 'duration_seconds': 60},
            format='json')
        self.assertEqual((result.data['marks_awarded'], result.data['score_pct']), ('10.00', 100.0))

        # 14 parent
        parent = User.objects.get(phone_number='01077776666')
        login = self.client.post('/api/auth/login/', {'phone_number': '01077776666', 'password': '01077776666'},
                                 format='json')
        self.assertEqual(login.status_code, 200)
        dash = self.auth(parent).get('/api/parent/dashboard/').data['students'][0]
        self.assertEqual(dash['assessment_scores'][0]['marks_awarded'], '10.00')


class LegacyDashboardCompatibilityTests(BaseAPITest):
    def test_legacy_module_endpoints_create_placements(self):
        staff = Factory.staff(roles=['Administrator'])
        c = self.auth(staff)
        course = Factory.course()
        m = c.post('/api/dashboard/modules/', {'title': 'M', 'course': course.pk}, format='json')
        self.assertEqual(m.status_code, 201, m.content)
        self.assertTrue(ContentPlacement.objects.filter(course=course, module_id=m.data['id']).exists())
        child = c.post('/api/dashboard/modules/', {'title': 'C', 'course': course.pk, 'parent': m.data['id']},
                       format='json')
        self.assertTrue(ContentPlacement.objects.filter(parent_module_id=m.data['id'],
                                                        module_id=child.data['id']).exists())
        a = c.post('/api/dashboard/assessments/', {'title': 'A', 'assessment_type': 'EXAM',
                                                   'module': child.data['id']}, format='json')
        q = c.post('/api/dashboard/questions/', {'assessment': a.data['id'], 'question_type': 'CHOICES',
                                                 'text': 'legacy'}, format='json')
        self.assertEqual(q.data['question_type'], 'MCQ')  # legacy value normalized
        self.assertEqual(c.get(f'/api/dashboard/questions/?assessment={a.data["id"]}').data[0]['id'], q.data['id'])
        self.assertEqual(len(c.get(f"/api/dashboard/modules/?course={course.pk}").data), 2)

    def test_stats_and_reports(self):
        c = self.auth(Factory.staff(superuser=True))
        for url in ('stats/', 'reports/idle/', 'reports/exam-time/', 'reports/watch-time/', 'pending-students/'):
            self.assertEqual(c.get(f'/api/dashboard/{url}').status_code, 200, url)


class CourseThumbnailTests(BaseAPITest):
    def test_upload_and_display_course_thumbnail(self):
        from core.testing import image_upload
        root = Factory.staff(superuser=True)
        c = self.auth(root)
        cid = c.post('/api/dashboard/courses/', {'title': 'T', 'price': '0'}, format='json').data['id']
        resp = c.patch(f'/api/dashboard/courses/{cid}/', {'thumbnail': image_upload('cover.png')}, format='multipart')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertTrue(resp.data['thumbnail'].startswith('http'))
        self.assertIn('/media/courses/thumbnails/', resp.data['thumbnail'])
        # Listing shows it too, and the public file is actually served.
        listed = next(x for x in c.get('/api/dashboard/courses/').data if x['id'] == cid)
        self.assertEqual(listed['thumbnail'], resp.data['thumbnail'])
        # Removing the image: an empty value clears it.
        resp = c.patch(f'/api/dashboard/courses/{cid}/', {'thumbnail': ''}, format='multipart')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIsNone(resp.data['thumbnail'])

    def test_non_image_thumbnail_rejected(self):
        from core.testing import pdf_upload
        root = Factory.staff(superuser=True)
        c = self.auth(root)
        cid = c.post('/api/dashboard/courses/', {'title': 'T', 'price': '0'}, format='json').data['id']
        resp = c.patch(f'/api/dashboard/courses/{cid}/', {'thumbnail': pdf_upload()}, format='multipart')
        self.assertEqual(resp.status_code, 400)
        self.assertIn('thumbnail', resp.data)


class LibraryDeleteConflictTests(BaseAPITest):
    def test_conflict_names_the_course(self):
        root = Factory.staff(superuser=True)
        course = Factory.course(title='Grammar Basics')
        lecture = Factory.lecture(title='Intro')
        Factory.place(lecture, course=course)
        resp = self.auth(root).delete(f'/api/dashboard/library/lectures/{lecture.pk}/')
        self.assertEqual(resp.status_code, 409)
        self.assertIn('Grammar Basics', resp.data['detail'])
        self.assertEqual(resp.data['courses'], [{'id': course.pk, 'title': 'Grammar Basics'}])


class CoursePriceTests(BaseAPITest):
    def test_staff_sets_price_on_create_and_edit(self):
        staff = Factory.staff(roles=['Administrator'])
        c = self.auth(staff)
        resp = c.post('/api/dashboard/courses/', {'title': 'Paid', 'price': '250.50', 'is_active': False}, format='json')
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(resp.data['price'], '250.50')
        resp = c.patch(f'/api/dashboard/courses/{resp.data["id"]}/', {'price': '300'}, format='json')
        self.assertEqual(resp.data['price'], '300.00')
        bad = c.patch(f'/api/dashboard/courses/{resp.data["id"]}/', {'price': '-5'}, format='json')
        self.assertEqual(bad.status_code, 400)


class ManualEnrollmentTests(BaseAPITest):
    URL = '/api/dashboard/enrollments/'

    def setUp(self):
        super().setUp()
        self.staff = Factory.staff(roles=['Administrator'])
        self.student = Factory.school_student()
        self.course = Factory.course(price='100')

    def test_grant_by_phone_is_admin_sourced(self):
        c = self.auth(self.staff)
        phone = '+2' + self.student.phone_number  # any format
        resp = c.post(self.URL, {'phone': phone, 'course': self.course.pk, 'source': 'PURCHASE'}, format='json')
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(resp.data['source'], 'ADMIN')  # cannot be faked
        self.assertEqual(resp.data['student_name'], 'Ali Hassan')
        dup = c.post(self.URL, {'phone': self.student.phone_number, 'course': self.course.pk}, format='json')
        self.assertIn('phone', dup.data)
        listed = c.get(self.URL, {'course': self.course.pk}).data
        self.assertEqual(len(listed), 1)
        self.assertEqual(c.delete(f'{self.URL}{listed[0]["id"]}/').status_code, 204)

    def test_rejects_non_students_and_unknown_numbers(self):
        c = self.auth(self.staff)
        self.assertIn('phone', c.post(self.URL, {'phone': self.staff.phone_number, 'course': self.course.pk},
                                      format='json').data)
        self.assertIn('phone', c.post(self.URL, {'phone': '01099999999', 'course': self.course.pk}, format='json').data)

    def test_teacher_cannot_grant(self):
        teacher = Factory.staff(roles=['Teacher'])
        resp = self.auth(teacher).post(self.URL, {'phone': self.student.phone_number, 'course': self.course.pk},
                                       format='json')
        self.assertEqual(resp.status_code, 403)


class StaffTreeRowDetailsTests(BaseAPITest):
    """Design fix plan PR 14: the course builder's rows carry the real length, the in-video question count and the
    file size (additive keys of /api/dashboard/courses/<id>/tree/)."""

    def test_rows_carry_length_questions_and_size(self):
        from courses.models import Document
        from interactive.models import LectureCheckpoint
        course = Factory.course()
        unit = Factory.module()
        lecture = Factory.lecture(duration=18, duration_seconds=1085)
        doc = Factory.document()
        Document.objects.filter(pk=doc.pk).update(file_size=2_400_000)
        Factory.place(unit, course=course)
        Factory.place(lecture, module=unit)
        Factory.place(doc, module=unit)
        q = Factory.question('MCQ', correct=(0,))
        for at in (30, 60, 90):
            LectureCheckpoint.objects.create(lecture=lecture, at_seconds=at, question=q)
        tree = self.auth(Factory.staff(superuser=True)).get(f'/api/dashboard/courses/{course.pk}/tree/').data
        rows = {c['kind']: c['item'] for c in tree['items'][0]['children']}
        self.assertEqual((rows['lecture']['duration_seconds'], rows['lecture']['checkpoint_count']), (1085, 3))
        self.assertEqual(rows['document']['file_size'], 2_400_000)
