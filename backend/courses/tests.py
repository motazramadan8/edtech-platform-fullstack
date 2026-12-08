import json
from decimal import Decimal

from django.test import TestCase, override_settings

from core.testing import BaseAPITest, Factory
from courses import tree
from courses.grading import grade, parse_submission
from courses.models import AssessmentAttempt, AssessmentQuestion, ContentPlacement, Course, Lecture
from courses.question_types import LEGACY_TYPE_MAP, normalize_question_type, question_issues
from payments.models import Enrollment


def submit(client, course, assessment, answers, duration=30):
    return client.post(f'/api/courses/{course.pk}/assessments/{assessment.pk}/submit/',
                       {'answers': answers, 'duration_seconds': duration}, format='json')


class QuestionTypeRegistryTests(TestCase):
    def test_legacy_types_map_to_canonical(self):
        self.assertEqual(LEGACY_TYPE_MAP, {'CHOICES': 'MCQ', 'MULTI_CHOICES': 'MULTI_SELECT',
                                           'REWRITE': 'SHORT_ANSWER'})
        self.assertEqual(normalize_question_type('CHOICES'), 'MCQ')

    def test_configuration_issues(self):
        self.assertEqual(question_issues('MCQ', [{'is_correct': True}, {'is_correct': False}]), [])
        self.assertTrue(question_issues('MCQ', [{'is_correct': True}, {'is_correct': True}]))
        self.assertTrue(question_issues('MULTI_SELECT', [{'is_correct': False}, {'is_correct': False}]))
        self.assertTrue(question_issues('SHORT_ANSWER', [{'is_correct': False}]))


class GradingTests(BaseAPITest):
    """Regression tests for the question-type drift (MCQ/MULTI_SELECT were never scored)."""

    def setUp(self):
        super().setUp()
        self.mcq = Factory.question('MCQ', correct=(1,))
        self.multi = Factory.question('MULTI_SELECT', correct=(0, 2))
        self.tf = Factory.question('TRUE_FALSE', correct=(0,), n_choices=2)
        self.short = Factory.question('SHORT_ANSWER')
        self.assessment = Factory.assessment([(self.mcq, 2), (self.multi, 3), (self.tf, 5), (self.short, 1)])
        self.course = Factory.course()
        Factory.place(self.assessment, course=self.course)
        self.student = Factory.school_student()

    def ids(self, q, idx):
        choices = list(q.choices.order_by('order'))
        return [choices[i].id for i in idx]

    def test_student_payload_has_no_answer_key_but_shows_marks(self):
        resp = self.auth(self.student).get(f'/api/courses/{self.course.pk}/assessments/{self.assessment.pk}/')
        self.assertEqual(resp.status_code, 200)
        raw = json.dumps(resp.data)
        self.assertNotIn('is_correct', raw)
        self.assertNotIn('correct_ids', raw)
        self.assertEqual([q['marks'] for q in resp.data['questions']], ['2.00', '3.00', '5.00', '1.00'])
        self.assertEqual(resp.data['total_marks'], '11.00')
        self.assertEqual({q['question_type'] for q in resp.data['questions']},
                         {'MCQ', 'MULTI_SELECT', 'TRUE_FALSE', 'SHORT_ANSWER'})
        self.assertEqual(resp.data['questions'][3]['choices'], [])

    def test_all_correct(self):
        resp = submit(self.auth(self.student), self.course, self.assessment, {
            str(self.mcq.id): {'selected_choice_ids': self.ids(self.mcq, [1])},
            str(self.multi.id): {'selected_choice_ids': self.ids(self.multi, [2, 0])},
            str(self.tf.id): {'selected_choice_ids': self.ids(self.tf, [0])},
            str(self.short.id): {'text_answer': 'my answer'},
        })
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(resp.data['marks_awarded'], '10.00')
        self.assertEqual(resp.data['gradable_marks'], '10.00')  # short answer excluded (manual)
        self.assertEqual(resp.data['total_marks'], '11.00')
        self.assertEqual(resp.data['score_pct'], 100.0)
        self.assertEqual(resp.data['score'], 3)
        review = {r['question_id']: r for r in resp.data['review']}
        self.assertIsNone(review[self.short.id]['is_correct'])
        self.assertEqual(review[self.mcq.id]['correct_choice_ids'], self.ids(self.mcq, [1]))

    def test_wrong_and_partial_answers(self):
        resp = submit(self.auth(self.student), self.course, self.assessment, {
            str(self.mcq.id): {'selected_choice_ids': self.ids(self.mcq, [0])},          # wrong
            str(self.multi.id): {'selected_choice_ids': self.ids(self.multi, [0])},      # partial ⇒ 0 (no partial)
            str(self.tf.id): {'selected_choice_ids': self.ids(self.tf, [0])},            # right (5)
        })
        self.assertEqual(resp.data['marks_awarded'], '5.00')
        self.assertEqual(resp.data['score_pct'], 50.0)

    def test_multiple_selection_on_single_choice_is_wrong(self):
        resp = submit(self.auth(self.student), self.course, self.assessment, {
            str(self.mcq.id): {'selected_choice_ids': self.ids(self.mcq, [0, 1, 2])}})
        self.assertEqual(resp.data['marks_awarded'], '0.00')

    def test_foreign_choice_ids_ignored(self):
        other = Factory.question('MCQ', correct=(0,))
        resp = submit(self.auth(self.student), self.course, self.assessment, {
            str(self.mcq.id): {'selected_choice_ids': self.ids(other, [0])}})
        self.assertEqual(resp.data['marks_awarded'], '0.00')

    def test_malformed_input_is_400_not_500(self):
        c = self.auth(self.student)
        self.assertEqual(submit(c, self.course, self.assessment, {}, duration='abc').status_code, 400)
        self.assertEqual(submit(c, self.course, self.assessment,
                                {str(self.mcq.id): {'selected_choice_ids': ['x']}}).status_code, 400)
        self.assertEqual(submit(c, self.course, self.assessment, ['not', 'a', 'dict']).status_code, 400)

    def test_reveal_never_hides_correct_answers_after_submit(self):
        self.assessment.reveal_answers = 'NEVER'
        self.assessment.save()
        resp = submit(self.auth(self.student), self.course, self.assessment, {})
        self.assertTrue(all(r['correct_choice_ids'] is None for r in resp.data['review']))

    def test_history_not_rewritten_when_assessment_changes(self):
        submit(self.auth(self.student), self.course, self.assessment, {
            str(self.tf.id): {'selected_choice_ids': self.ids(self.tf, [0])}})
        attempt = AssessmentAttempt.objects.get()
        AssessmentQuestion.objects.filter(question=self.tf).update(marks=Decimal('50'))
        self.tf.text = 'changed'
        self.tf.default_marks = Decimal('9')
        self.tf.save()
        attempt.refresh_from_db()
        self.assertEqual(attempt.marks_awarded, Decimal('5.00'))
        snap = next(a for a in attempt.answers if a['id'] == self.tf.id)
        self.assertEqual(snap['text'], 'Q?')
        self.assertEqual(snap['marks'], '5.00')

    def test_default_marks_change_does_not_affect_assessment_marks(self):
        self.mcq.default_marks = Decimal('100')
        self.mcq.save()
        resp = self.auth(self.student).get(f'/api/courses/{self.course.pk}/assessments/{self.assessment.pk}/')
        self.assertEqual(resp.data['questions'][0]['marks'], '2.00')

    def test_pure_grade_function(self):
        parsed, duration = parse_submission({'answers': {str(self.mcq.id): {'selected_choice_ids':
                                                                             self.ids(self.mcq, [1])}},
                                             'duration_seconds': 999999})
        self.assertEqual(duration, 24 * 3600)
        links = list(self.assessment.assessment_questions.select_related('question'))
        result = grade(self.assessment, links, parsed)
        self.assertEqual(result['marks_awarded'], Decimal('2'))


class TreeIntegrityTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.unit = Factory.module('Unit')
        self.sub = Factory.module('Sub')
        Factory.place(self.unit, course=self.course)
        Factory.place(self.sub, module=self.unit)

    def test_cycle_prevention(self):
        with self.assertRaises(Exception):
            tree.add_existing(kind='module', target_id=self.unit.pk, parent_module_id=self.sub.pk)
        with self.assertRaises(Exception):
            tree.add_existing(kind='module', target_id=self.unit.pk, parent_module_id=self.unit.pk)

    def test_duplicate_in_same_container_rejected(self):
        lec = Factory.lecture()
        tree.add_existing(kind='lecture', target_id=lec.pk, parent_module_id=self.sub.pk)
        with self.assertRaises(Exception):
            tree.add_existing(kind='lecture', target_id=lec.pk, parent_module_id=self.sub.pk)

    def test_reorder_requires_full_sibling_set(self):
        a, b = Factory.lecture('a'), Factory.lecture('b')
        pa = tree.add_existing(kind='lecture', target_id=a.pk, parent_module_id=self.sub.pk)
        pb = tree.add_existing(kind='lecture', target_id=b.pk, parent_module_id=self.sub.pk)
        with self.assertRaises(Exception):
            tree.reorder(ordered_ids=[pb.pk], parent_module_id=self.sub.pk)
        tree.reorder(ordered_ids=[pb.pk, pa.pk], parent_module_id=self.sub.pk)
        self.assertEqual([n['obj'].title for n in tree.load_tree(module=self.sub)], ['b', 'a'])

    def test_move_between_containers_and_courses(self):
        lec = Factory.lecture()
        p = tree.add_existing(kind='lecture', target_id=lec.pk, parent_module_id=self.sub.pk)
        tree.move(p, parent_module_id=self.unit.pk)
        self.assertEqual(ContentPlacement.objects.get(pk=p.pk).parent_module_id, self.unit.pk)
        other = Factory.course(title='Other')
        tree.move(p, course_id=other.pk)
        self.assertTrue(tree.course_contains(other, 'lecture', lec.pk))
        self.assertFalse(tree.course_contains(self.course, 'lecture', lec.pk))

    def test_moving_module_into_own_descendant_rejected(self):
        p = ContentPlacement.objects.get(course=self.course, module=self.unit)
        with self.assertRaises(Exception):
            tree.move(p, parent_module_id=self.sub.pk)

    def test_deleting_course_keeps_library_content(self):
        lec = Factory.lecture()
        Factory.place(lec, module=self.sub)
        self.course.delete()
        self.assertTrue(Lecture.objects.filter(pk=lec.pk).exists())
        self.assertTrue(type(self.unit).objects.filter(pk=self.unit.pk).exists())

    def test_inactive_module_hides_subtree_for_students(self):
        lec = Factory.lecture()
        Factory.place(lec, module=self.sub)
        self.sub.is_active = False
        self.sub.save()
        self.assertFalse(tree.course_contains(self.course, 'lecture', lec.pk))
        self.assertTrue(tree.course_contains(self.course, 'lecture', lec.pk, active_only=False))


class ReuseVsDuplicateTests(BaseAPITest):
    """Always-latest policy: shared entities update everywhere; duplicates are independent."""

    def setUp(self):
        super().setUp()
        self.teacher = Factory.staff(roles=['Content Manager'])
        self.a, self.b = Factory.course(title='A'), Factory.course(title='B')
        self.unit = Factory.module('Unit 3')
        self.lec = Factory.lecture('L1')
        Factory.place(self.unit, course=self.a)
        Factory.place(self.lec, module=self.unit)

    def test_reuse_module_shares_contents_including_later_additions(self):
        c = self.auth(self.teacher)
        resp = c.post('/api/dashboard/placements/', {'kind': 'module', 'target_id': self.unit.pk,
                                                       'course': self.b.pk}, format='json')
        self.assertEqual(resp.status_code, 201, resp.content)
        new_lec = Factory.lecture('L2')
        c.post('/api/dashboard/placements/', {'kind': 'lecture', 'target_id': new_lec.pk,
                                               'parent_module': self.unit.pk}, format='json')
        for course in (self.a, self.b):
            self.assertEqual(tree.reachable(course).lectures, {self.lec.pk, new_lec.pk})
        c.patch(f'/api/dashboard/library/lectures/{self.lec.pk}/', {'title': 'Edited'}, format='json')
        titles = [n['children'][0]['obj'].title for n in tree.load_tree(course=self.b)]
        self.assertEqual(titles, ['Edited'])

    def test_duplicate_module_is_independent(self):
        c = self.auth(self.teacher)
        resp = c.post(f'/api/dashboard/library/modules/{self.unit.pk}/duplicate/', {'place_in_course': self.b.pk},
                      format='json')
        self.assertEqual(resp.status_code, 201, resp.content)
        copy_lectures = tree.reachable(self.b).lectures
        self.assertEqual(len(copy_lectures), 1)
        self.assertNotIn(self.lec.pk, copy_lectures)
        Lecture.objects.filter(pk__in=copy_lectures).update(title='copy edited')
        self.lec.refresh_from_db()
        self.assertEqual(self.lec.title, 'L1')

    def test_remove_placement_keeps_entity(self):
        p = ContentPlacement.objects.get(lecture=self.lec)
        self.assertEqual(self.auth(self.teacher).delete(f'/api/dashboard/placements/{p.pk}/').status_code, 204)
        self.assertTrue(Lecture.objects.filter(pk=self.lec.pk).exists())

    def test_cannot_delete_referenced_library_entity(self):
        resp = self.auth(self.teacher).delete(f'/api/dashboard/library/lectures/{self.lec.pk}/')
        self.assertEqual(resp.status_code, 409)
        self.assertEqual([c['id'] for c in resp.data['courses']], [self.a.pk])

    def test_teacher_cannot_edit_others_content_or_shared_module(self):
        teacher = Factory.staff(roles=['Teacher'])
        c = self.auth(teacher)
        self.assertEqual(c.patch(f'/api/dashboard/library/lectures/{self.lec.pk}/', {'title': 'x'},
                                 format='json').status_code, 403)
        mine = c.post('/api/dashboard/library/lectures/', {'title': 'Mine', 'video_source': 'EXTERNAL',
                                                            'video_url': 'https://youtu.be/dQw4w9WgXcQ'},
                      format='json')
        self.assertEqual(mine.status_code, 201, mine.content)
        self.assertEqual(mine.data['video_provider'], 'YOUTUBE')
        resp = c.post('/api/dashboard/placements/', {'kind': 'lecture', 'target_id': mine.data['id'],
                                                      'parent_module': self.unit.pk}, format='json')
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(c.patch(f'/api/dashboard/library/lectures/{mine.data["id"]}/', {'title': 'ok'},
                                 format='json').status_code, 200)
        # but teachers may reuse others' content by duplicating it
        self.assertEqual(c.post(f'/api/dashboard/library/lectures/{self.lec.pk}/duplicate/').status_code, 201)


class VideoSourceTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.c = self.auth(Factory.staff(roles=['Content Manager']))

    def test_external_url_validated(self):
        bad = self.c.post('/api/dashboard/library/lectures/', {'title': 't', 'video_source': 'EXTERNAL',
                                                                 'video_url': 'http://insecure.example/v.mp4'},
                          format='json')
        self.assertEqual(bad.status_code, 400)
        missing = self.c.post('/api/dashboard/library/lectures/', {'title': 't', 'video_source': 'EXTERNAL'},
                              format='json')
        self.assertEqual(missing.status_code, 400)

    def test_upload_requires_real_video(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        fake = SimpleUploadedFile('v.mp4', b'not a video at all', content_type='video/mp4')
        resp = self.c.post('/api/dashboard/library/lectures/', {'title': 't', 'video_source': 'UPLOAD',
                                                                  'video_file': fake}, format='multipart')
        self.assertEqual(resp.status_code, 400)
        real = SimpleUploadedFile('v.mp4', b'\x00\x00\x00\x18ftypmp42' + b'\x00' * 64, content_type='video/mp4')
        resp = self.c.post('/api/dashboard/library/lectures/', {'title': 't', 'video_source': 'UPLOAD',
                                                                  'video_file': real}, format='multipart')
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertIn('/api/media/f/', resp.data['video_file_url'])

    def test_switching_source_clears_other(self):
        lec = self.c.post('/api/dashboard/library/lectures/', {'title': 't', 'video_source': 'EXTERNAL',
                                                                 'video_url': 'https://youtu.be/dQw4w9WgXcQ'},
                          format='json').data
        self.assertEqual(lec['video_provider'], 'YOUTUBE')
        resp = self.c.patch(f'/api/dashboard/library/lectures/{lec["id"]}/', {'video_source': 'NONE'}, format='json')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data['video_url'], '')


class VimeoRetiredTests(BaseAPITest):
    """Vimeo is no longer a lecture video source (YouTube + upload): the API refuses a new or changed Vimeo link, and an
    existing Vimeo lecture (no data migration) still reads, edits and shows as before."""
    URL = '/api/dashboard/library/lectures/'

    def setUp(self):
        super().setUp()
        self.c = self.auth(Factory.staff(roles=['Content Manager']))

    def vimeo_row(self):
        return Factory.lecture(title='Old Vimeo', video_source='EXTERNAL', video_url='https://vimeo.com/76979871',
                               video_provider='VIMEO', external_video_id='76979871')

    def test_create_with_vimeo_link_refused(self):
        for url in ('https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'):
            resp = self.c.post(self.URL, {'title': 't', 'video_source': 'EXTERNAL', 'video_url': url}, format='json')
            self.assertEqual(resp.status_code, 400, resp.content)
            self.assertIn('video_url', resp.data)
            # the source is inferred from the link when not given: still refused
            resp = self.c.post(self.URL, {'title': 't', 'video_url': url}, format='json')
            self.assertEqual(resp.status_code, 400, resp.content)
        self.assertFalse(Lecture.objects.filter(video_provider='VIMEO').exists())

    def test_vimeo_is_recognised_by_host(self):
        """Any vimeo.com link (any case, any path) is refused; a link that only mentions vimeo.com elsewhere is not."""
        for url in ('https://VIMEO.com/1', 'https://vimeo.com/channels/staffpicks/1', 'https://vimeo.com/showcase/9'):
            resp = self.c.post(self.URL, {'title': 't', 'video_source': 'EXTERNAL', 'video_url': url}, format='json')
            self.assertEqual(resp.status_code, 400, (url, resp.content))
        for url in ('https://example.com/vimeo.com/1', 'https://notvimeo.com/1'):
            resp = self.c.post(self.URL, {'title': 't', 'video_source': 'EXTERNAL', 'video_url': url}, format='json')
            self.assertEqual(resp.status_code, 201, (url, resp.content))

    def test_update_to_vimeo_refused(self):
        lec = self.c.post(self.URL, {'title': 't', 'video_source': 'EXTERNAL',
                                     'video_url': 'https://youtu.be/dQw4w9WgXcQ'}, format='json').data
        resp = self.c.patch(f'{self.URL}{lec["id"]}/', {'video_url': 'https://vimeo.com/123'}, format='json')
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertIn('video_url', resp.data)
        self.assertEqual(Lecture.objects.get(pk=lec['id']).video_provider, 'YOUTUBE')

    def test_youtube_and_upload_still_accepted(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        yt = self.c.post(self.URL, {'title': 'yt', 'video_source': 'EXTERNAL',
                                    'video_url': 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}, format='json')
        self.assertEqual(yt.status_code, 201, yt.content)
        self.assertEqual((yt.data['video_provider'], yt.data['external_video_id']), ('YOUTUBE', 'dQw4w9WgXcQ'))
        real = SimpleUploadedFile('v.mp4', b'\x00\x00\x00\x18ftypmp42' + b'\x00' * 64, content_type='video/mp4')
        up = self.c.post(self.URL, {'title': 'up', 'video_source': 'UPLOAD', 'video_file': real}, format='multipart')
        self.assertEqual(up.status_code, 201, up.content)
        self.assertEqual(up.data['video_source'], 'UPLOAD')
        # updating a lecture to YouTube still works
        resp = self.c.patch(f'{self.URL}{up.data["id"]}/', {'video_source': 'EXTERNAL',
                                                            'video_url': 'https://youtu.be/dQw4w9WgXcQ'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['video_provider'], 'YOUTUBE')

    def test_existing_vimeo_lecture_still_editable_and_readable(self):
        lec = self.vimeo_row()
        resp = self.c.patch(f'{self.URL}{lec.pk}/', {'title': 'Renamed'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        lec.refresh_from_db()
        self.assertEqual((lec.title, lec.video_provider, lec.external_video_id), ('Renamed', 'VIMEO', '76979871'))
        # resending its own stored link is not a change to Vimeo
        resp = self.c.patch(f'{self.URL}{lec.pk}/', {'video_url': 'https://vimeo.com/76979871'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        # but a different Vimeo link is
        resp = self.c.patch(f'{self.URL}{lec.pk}/', {'video_url': 'https://vimeo.com/1'}, format='json')
        self.assertEqual(resp.status_code, 400, resp.content)
        # and it can be moved to YouTube
        resp = self.c.patch(f'{self.URL}{lec.pk}/', {'video_url': 'https://youtu.be/dQw4w9WgXcQ'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['video_provider'], 'YOUTUBE')

    def test_model_clean_refuses_new_vimeo_keeps_existing(self):
        from django.core.exceptions import ValidationError
        new = Lecture(title='n', video_source='EXTERNAL', video_url='https://vimeo.com/5')
        with self.assertRaises(ValidationError):
            new.full_clean()
        old = self.vimeo_row()
        old.title = 'admin edit'
        old.full_clean()  # unchanged link: fine (admin edits of an existing row keep working)
        old.video_url = 'https://vimeo.com/6'
        with self.assertRaises(ValidationError):
            old.full_clean()


class AudienceVisibilityTests(BaseAPITest):
    def test_exact_system_grade_combinations(self):
        lk = Factory.lookups()
        third = Factory.course(all_systems=False, title='Third')
        Factory.audience(third, lk['system'], '3')
        all_grades = Factory.course(all_systems=False, title='AllGrades')
        Factory.audience(all_grades, lk['system'], '')
        azhari = Factory.course(all_systems=False, title='Azhari')
        Factory.audience(azhari, lk['other_system'], '3')
        hidden = Factory.course(active=False, title='Hidden')
        Factory.audience(hidden, lk['system'], '')

        def titles(user):
            return {c['title'] for c in self.auth(user).get('/api/courses/').data['results']}

        self.assertEqual(titles(Factory.school_student(grade='3')), {'Third', 'AllGrades'})
        self.assertEqual(titles(Factory.school_student(grade='1')), {'AllGrades'})

    def test_lecture_count_is_derived_from_tree(self):
        course = Factory.course()
        unit, sub = Factory.module(), Factory.module()
        Factory.place(unit, course=course)
        Factory.place(sub, module=unit)
        for i in range(3):
            Factory.place(Factory.lecture(f'l{i}'), module=sub)
        Factory.place(Factory.lecture('root'), course=course)
        data = self.auth(Factory.school_student()).get('/api/courses/').data['results'][0]
        self.assertEqual(data['lecture_count'], 4)
        self.assertEqual(data['module_count'], 2)


class ContentAccessTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.paid = Factory.course(price='100')
        self.unit = Factory.module()
        self.sub = Factory.module()
        self.lec = Factory.lecture()
        self.doc = Factory.document()
        Factory.place(self.unit, course=self.paid)
        Factory.place(self.sub, module=self.unit)
        Factory.place(self.lec, module=self.sub)
        Factory.place(self.doc, module=self.sub)
        self.student = Factory.school_student()

    def test_paid_content_requires_license(self):
        c = self.auth(self.student)
        self.assertEqual(c.get(f'/api/courses/{self.paid.pk}/lectures/{self.lec.pk}/').status_code, 403)
        tree_resp = c.get(f'/api/courses/{self.paid.pk}/tree/')
        self.assertEqual(tree_resp.status_code, 200)
        self.assertFalse(tree_resp.data['has_access'])
        leaf = tree_resp.data['items'][0]['children'][0]['children'][0]
        self.assertIsNone(leaf['item']['video']['url'])

    def test_nested_content_reachable_after_purchase(self):
        Enrollment.objects.create(user=self.student, course=self.paid)
        c = self.auth(self.student)
        self.assertEqual(c.get(f'/api/courses/{self.paid.pk}/lectures/{self.lec.pk}/').status_code, 200)
        self.assertEqual(c.get(f'/api/courses/{self.paid.pk}/modules/{self.sub.pk}/').status_code, 200)
        doc = c.get(f'/api/courses/{self.paid.pk}/documents/{self.doc.pk}/').data
        self.assertIn('/api/media/f/', doc['file'])
        modules = c.get(f'/api/courses/{self.paid.pk}/modules/').data
        self.assertEqual(modules[0]['children'][0]['lectures'][0]['id'], self.lec.pk)

    def test_tree_lists_the_lectures_this_student_opened(self):
        Enrollment.objects.create(user=self.student, course=self.paid)
        c = self.auth(self.student)
        self.assertEqual(c.get(f'/api/courses/{self.paid.pk}/tree/').data['opened_lecture_ids'], [])
        c.get(f'/api/courses/{self.paid.pk}/lectures/{self.lec.pk}/')  # opening records the progress
        self.assertEqual(c.get(f'/api/courses/{self.paid.pk}/tree/').data['opened_lecture_ids'], [self.lec.pk])
        other = self.auth(Factory.school_student()).get(f'/api/courses/{self.paid.pk}/tree/').data
        self.assertEqual(other['opened_lecture_ids'], [])  # never another student's

    def test_item_from_another_course_is_404(self):
        free = Factory.course()
        c = self.auth(self.student)
        self.assertEqual(c.get(f'/api/courses/{free.pk}/lectures/{self.lec.pk}/').status_code, 404)
        self.assertEqual(c.get(f'/api/courses/{free.pk}/documents/{self.doc.pk}/').status_code, 404)


class PrivateMediaTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.doc = Factory.document()
        Factory.place(self.doc, course=self.course)
        self.student = Factory.school_student()

    @override_settings(MEDIA_USE_X_ACCEL=False)  # Django streams the file itself (dev mode)
    def test_signed_url_serves_file_and_expires(self):
        from unittest import mock
        url = self.auth(self.student).get(f'/api/courses/{self.course.pk}/documents/{self.doc.pk}/').data['file']
        path = url.split('testserver', 1)[1]
        self.client.force_authenticate(None)
        resp = self.client.get(path)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(b''.join(resp.streaming_content), b'%PDF-1.4\n%test\n')
        with mock.patch('media_access.signing.time.time', return_value=10 ** 11):
            self.assertEqual(self.client.get(path).status_code, 404)

    def test_tampered_or_forged_token_rejected(self):
        self.assertEqual(self.client.get('/api/media/f/forged-token/').status_code, 404)
        from django.core import signing
        forged = signing.dumps({'n': '../../etc/passwd', 'e': 10 ** 11, 'd': 0}, salt='media_access.signed-file')
        self.assertEqual(self.client.get(f'/api/media/f/{forged}/').status_code, 404)

    def test_private_files_not_served_by_dev_media_route(self):
        with self.settings(DEBUG=True):
            self.assertEqual(self.client.get(f'/media/{self.doc.file.name}').status_code, 404)

    def test_x_accel_mode_delegates_to_nginx(self):
        url = self.auth(self.student).get(f'/api/courses/{self.course.pk}/documents/{self.doc.pk}/').data['file']
        with self.settings(MEDIA_USE_X_ACCEL=True):
            resp = self.client.get(url.split('testserver', 1)[1])
        self.assertEqual(resp['X-Accel-Redirect'], '/protected-media/' + self.doc.file.name)


class LegacyDataMigrationTests(TestCase):
    """The legacy→library sync (same code as migration 0007) on representative legacy rows."""

    def test_sync_from_legacy(self):
        from courses.legacy_sync import sync_from_legacy
        from courses.models import Assessment, CourseModule, Question
        lk = Factory.lookups()
        course = Course.objects.create(title='Legacy')
        course.education_systems.add(lk['system'])
        root = CourseModule.objects.create(title='root', course=course)
        child = CourseModule.objects.create(title='child', course=course, parent=root)
        lec = Lecture.objects.create(title='lec', module=child, video_url='https://youtu.be/dQw4w9WgXcQ')
        a = Assessment.objects.create(title='a', module=child, assessment_type='QUIZ')
        q1 = Question.objects.create(assessment=a, question_type='CHOICES', text='q1', order=1)
        q2 = Question.objects.create(assessment=a, question_type='REWRITE', text='q2', order=2)
        sync_from_legacy()
        sync_from_legacy()  # idempotent
        self.assertEqual(tree.reachable(course).lectures, {lec.pk})
        self.assertEqual(ContentPlacement.objects.count(), 4)
        self.assertEqual(course.audiences.get().education_system, lk['system'])
        q1.refresh_from_db(), q2.refresh_from_db(), lec.refresh_from_db()
        self.assertEqual((q1.question_type, q2.question_type), ('MCQ', 'SHORT_ANSWER'))
        self.assertEqual(list(a.assessment_questions.values_list('marks', flat=True)), [Decimal('1'), Decimal('1')])
        self.assertEqual((lec.video_source, lec.video_provider), ('EXTERNAL', 'YOUTUBE'))


class LegacyQuestionTypeNormalisationTests(TestCase):
    """QUESTIONS §16: legacy type values are stored and shown as the canonical type."""

    def test_save_stores_canonical_type(self):
        from courses.models import Question
        for legacy, canonical in (('MULTI_CHOICES', 'MULTI_SELECT'), ('CHOICES', 'MCQ'), ('REWRITE', 'SHORT_ANSWER')):
            q = Question.objects.create(question_type=legacy, text=f'q {legacy}', max_selections=2)
            q.refresh_from_db()
            self.assertEqual(q.question_type, canonical)

    def test_bank_output_shows_canonical_type_for_a_legacy_row(self):
        from courses.models import Question
        from dashboard_api.library_serializers import BankQuestionSerializer
        q = Question.objects.create(question_type='MCQ', text='legacy row', max_selections=2)
        Question.objects.filter(pk=q.pk).update(question_type='MULTI_CHOICES')  # a row seeded before the fix
        q.refresh_from_db()
        data = BankQuestionSerializer(q, context={}).data
        self.assertEqual(data['question_type'], 'MULTI_SELECT')
        self.assertEqual(data['max_selections'], 2)
