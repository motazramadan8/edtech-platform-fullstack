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
