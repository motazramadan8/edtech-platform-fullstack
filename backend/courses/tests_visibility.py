"""§18 "visible to students": staff hide or show each module, lecture, document and assessment.

The switch is the existing `is_active` of each library entity (CourseModule, Lecture, Document, Assessment), set from
the course builder through the library PATCH endpoint. Hidden = invisible to students everywhere they could reach
it; a hidden module hides everything under it. Totals rule: hidden lectures count neither in the student's
"watched" numbers nor in their denominators. Staff still see everything, marked hidden.
"""
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage

from accounts.parent_views import learning_analytics
from core.testing import BaseAPITest, Factory
from courses import hls
from courses.models import Assessment, CourseModule, Document, Lecture, LectureProgress
from courses.tests_hls import MASTER, VARIANT


def hide(obj):
    type(obj).objects.filter(pk=obj.pk).update(is_active=False)


def show(obj):
    type(obj).objects.filter(pk=obj.pk).update(is_active=True)


def ids(nodes, kind):
    out = []
    for n in nodes:
        if n['kind'] == kind:
            out.append(n['item']['id'])
        out += ids(n['children'], kind)
    return out


class VisibilityFixture(BaseAPITest):
    """A free course: [unit: lecture A, lecture B (in unit), exam], root lecture C, a second unit with lecture D."""

    def setUp(self):
        super().setUp()
        self.course = Factory.course(price='0')
        self.unit = Factory.module('Unit')
        self.unit2 = Factory.module('Unit 2')
        self.a = Factory.lecture('Lesson A', description='present simple')
        self.b = Factory.lecture('Lesson B')
        self.c = Factory.lecture('Lesson C')
        self.d = Factory.lecture('Lesson D')
        for lec in (self.a, self.b, self.c, self.d):
            Lecture.objects.filter(pk=lec.pk).update(duration_seconds=100)
        self.doc = Document.objects.create(title='present simple notes')
        self.exam = Factory.assessment([(Factory.question(), 1)], title='Exam')
        Factory.place(self.unit, course=self.course, order=0)
        Factory.place(self.a, module=self.unit, order=0)
        Factory.place(self.b, module=self.unit, order=1)
        Factory.place(self.doc, module=self.unit, order=2)
        Factory.place(self.exam, module=self.unit, order=3)
        Factory.place(self.c, course=self.course, order=1)
        Factory.place(self.unit2, course=self.course, order=2)
        Factory.place(self.d, module=self.unit2, order=0)
        self.student = Factory.school_student()
        self.teacher = Factory.staff(roles=['Content Manager'])

    def as_student(self):
        return self.auth(self.student)

    def tree(self, user=None):
        r = self.auth(user or self.student).get(f'/api/courses/{self.course.pk}/tree/')
        self.assertEqual(r.status_code, 200)
        return r.data

    def lecture_url(self, lec, suffix=''):
        return f'/api/courses/{self.course.pk}/lectures/{lec.pk}/{suffix}'


class DefaultsTests(VisibilityFixture):
    def test_new_and_existing_rows_are_visible_by_default(self):
        for model in (CourseModule, Lecture, Document, Assessment):
            self.assertTrue(model._meta.get_field('is_active').default, model)
        self.assertFalse(CourseModule.objects.filter(is_active=False).exists())
        self.assertFalse(Lecture.objects.filter(is_active=False).exists())

    def test_nothing_hidden_means_students_see_everything(self):
        data = self.tree()
        self.assertEqual(sorted(ids(data['items'], 'lecture')), sorted([self.a.pk, self.b.pk, self.c.pk, self.d.pk]))
        self.assertEqual(ids(data['items'], 'assessment'), [self.exam.pk])
        self.assertEqual(ids(data['items'], 'document'), [self.doc.pk])


class HiddenLectureTests(VisibilityFixture):
    def test_tree_outline_and_course_detail_skip_it(self):
        hide(self.b)
        self.assertNotIn(self.b.pk, ids(self.tree()['items'], 'lecture'))
        c = self.as_student()
        detail = c.get(f'/api/courses/{self.course.pk}/')
        self.assertEqual(detail.status_code, 200)
        self.assertNotIn('Lesson B', str(detail.data))
        listing = c.get('/api/courses/')
        row = next(x for x in (listing.data.get('results', listing.data)) if x['id'] == self.course.pk)
        self.assertEqual(row['lecture_count'], 3)
        unit = c.get(f'/api/courses/{self.course.pk}/modules/{self.unit.pk}/')
        self.assertEqual(unit.status_code, 200)
        self.assertNotIn('Lesson B', str(unit.data))

    def test_lecture_page_playback_search_progress_complete_refused(self):
        hide(self.b)
        c = self.as_student()
        self.assertEqual(c.get(self.lecture_url(self.b)).status_code, 404)
        self.assertEqual(c.get(self.lecture_url(self.b, 'playback/')).status_code, 404)
        self.assertEqual(c.get(self.lecture_url(self.b, 'search/'), {'q': 'lesson'}).status_code, 404)
        self.assertEqual(c.post(self.lecture_url(self.b, 'progress/'), {'position': 5}, format='json').status_code,
                         404)
        self.assertEqual(c.post(self.lecture_url(self.b, 'complete/')).status_code, 404)
        self.assertFalse(LectureProgress.objects.filter(user=self.student, lecture=self.b).exists())
        # the visible lecture next to it still works
        self.assertEqual(c.get(self.lecture_url(self.a)).status_code, 200)

    def test_opened_ids_do_not_name_a_hidden_lecture(self):
        c = self.as_student()
        c.get(self.lecture_url(self.b))
        self.assertIn(self.b.pk, self.tree()['opened_lecture_ids'])
        hide(self.b)
        self.assertNotIn(self.b.pk, self.tree()['opened_lecture_ids'])

    def test_completed_ids_do_not_name_a_hidden_lecture(self):
        """§18 × §24: the tree's completed_lecture_ids follows the same rule as opened_lecture_ids."""
        c = self.as_student()
        self.assertEqual(c.post(self.lecture_url(self.b, 'complete/')).status_code, 200)
        self.assertIn(self.b.pk, self.tree()['completed_lecture_ids'])
        hide(self.b)
        self.assertNotIn(self.b.pk, self.tree()['completed_lecture_ids'])
        self.assertNotIn(self.b.pk, self.tree()['opened_lecture_ids'])

    def test_showing_it_again_restores_access(self):
        hide(self.b)
        self.assertEqual(self.as_student().get(self.lecture_url(self.b)).status_code, 404)
        show(self.b)
        self.assertEqual(self.as_student().get(self.lecture_url(self.b)).status_code, 200)


class HiddenModuleTests(VisibilityFixture):
    def test_hides_every_child(self):
        hide(self.unit)
        data = self.tree()
        self.assertNotIn(self.unit.pk, ids(data['items'], 'module'))
        self.assertEqual(sorted(ids(data['items'], 'lecture')), sorted([self.c.pk, self.d.pk]))
        self.assertEqual(ids(data['items'], 'assessment'), [])
        self.assertEqual(ids(data['items'], 'document'), [])
        c = self.as_student()
        self.assertEqual(c.get(f'/api/courses/{self.course.pk}/modules/{self.unit.pk}/').status_code, 404)
        self.assertEqual(c.get(self.lecture_url(self.a)).status_code, 404)
        self.assertEqual(c.get(f'/api/courses/{self.course.pk}/documents/{self.doc.pk}/').status_code, 404)
        self.assertEqual(c.get(f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/').status_code, 404)
        self.assertEqual(c.post(f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/start/').status_code,
                         404)
        modules = c.get(f'/api/courses/{self.course.pk}/modules/')
        self.assertEqual([m['id'] for m in modules.data], [self.unit2.pk])

    def test_nested_hidden_module(self):
        inner = Factory.module('Inner')
        deep = Factory.lecture('Deep')
        Factory.place(inner, module=self.unit2, order=1)
        Factory.place(deep, module=inner)
        self.assertIn(deep.pk, ids(self.tree()['items'], 'lecture'))
        hide(inner)
        self.assertNotIn(deep.pk, ids(self.tree()['items'], 'lecture'))
        self.assertEqual(self.as_student().get(self.lecture_url(deep)).status_code, 404)


class HiddenAssessmentTests(VisibilityFixture):
    def url(self, suffix=''):
        return f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/{suffix}'

    def test_cannot_be_listed_opened_started_or_submitted(self):
        hide(self.exam)
        c = self.as_student()
        self.assertEqual(c.get(self.url()).status_code, 404)
        self.assertEqual(c.post(self.url('start/')).status_code, 404)
        r = c.post(self.url('submit/'), {'answers': {}, 'duration_seconds': 10}, format='json')
        self.assertEqual(r.status_code, 404)
        listed = c.get(f'/api/courses/{self.course.pk}/modules/{self.unit.pk}/assessments/')
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.data, [])

    def test_hidden_after_start_cannot_be_submitted(self):
        c = self.as_student()
        self.assertIn(c.post(self.url('start/')).status_code, (200, 201))
        hide(self.exam)
        r = c.post(self.url('submit/'), {'answers': {}, 'duration_seconds': 10}, format='json')
        self.assertEqual(r.status_code, 404)


class StudentHomeTests(VisibilityFixture):
    def overview(self):
        r = self.as_student().get('/api/students/me/overview/', {'v': '2'})
        self.assertEqual(r.status_code, 200)
        return r.data

    def test_next_lesson_skips_hidden(self):
        c = self.as_student()
        c.get(self.lecture_url(self.c))  # use the course so it is in the student's progress
        self.assertEqual(self.overview()['next_lesson']['lecture_id'], self.a.pk)
        hide(self.a)
        self.assertEqual(self.overview()['next_lesson']['lecture_id'], self.b.pk)
        hide(self.unit)
        self.assertEqual(self.overview()['next_lesson']['lecture_id'], self.c.pk)

    def test_continue_lecture_and_todo_skip_hidden(self):
        from payments.models import Enrollment
        Enrollment.objects.create(user=self.student, course=self.course)
        c = self.as_student()
        c.get(self.lecture_url(self.a))
        c.get(self.lecture_url(self.b))  # opened last
        ov = self.overview()
        self.assertEqual(ov['continue_lecture']['lecture_id'], self.b.pk)
        self.assertEqual([t['assessment_id'] for t in ov['todo']], [self.exam.pk])
        hide(self.b)
        hide(self.exam)
        ov = self.overview()
        self.assertEqual(ov['continue_lecture']['lecture_id'], self.a.pk)
        self.assertEqual(ov['todo'], [])

    def test_completion_totals_exclude_hidden_lectures(self):
        from payments.models import Enrollment
        Enrollment.objects.create(user=self.student, course=self.course)
        c = self.as_student()
        c.get(self.lecture_url(self.a))
        c.get(self.lecture_url(self.b))
        ov = self.overview()
        self.assertEqual((ov['lectures_watched'], ov['lectures_total']), (2, 4))
        self.assertEqual(ov['completion_pct'], 50.0)
        hide(self.b)  # a watched lecture is hidden: out of both the numerator and the denominator
        ov = self.overview()
        self.assertEqual((ov['lectures_watched'], ov['lectures_total']), (1, 3))
        course = next(x for x in ov['courses'] if x['course_id'] == self.course.pk)
        self.assertEqual((course['lectures_watched'], course['total_lectures']), (1, 3))
        hide(self.unit2)  # an unwatched lecture under a hidden unit: out of the denominator
        ov = self.overview()
        self.assertEqual((ov['lectures_watched'], ov['lectures_total']), (1, 2))
        self.assertEqual(ov['completion_pct'], 50.0)

    def test_parent_dashboard_uses_the_same_totals(self):
        from payments.models import Enrollment
        Enrollment.objects.create(user=self.student, course=self.course)
        self.as_student().get(self.lecture_url(self.a))
        hide(self.a)
        data = learning_analytics(self.student)
        self.assertEqual((data['lectures_watched'], data['lectures_total']), (0, 3))


class InLessonSearchTests(VisibilityFixture):
    def test_hidden_document_is_not_found(self):
        c = self.as_student()
        r = c.get(self.lecture_url(self.a, 'search/'), {'q': 'present simple'})
        self.assertIn(self.doc.pk, [x.get('id') for x in r.data['results']])
        hide(self.doc)
        r = c.get(self.lecture_url(self.a, 'search/'), {'q': 'present simple'})
        self.assertEqual(r.status_code, 200)
        self.assertNotIn(self.doc.pk, [x.get('id') for x in r.data['results']])


class StaffTests(VisibilityFixture):
    def test_staff_still_see_everything_marked_hidden(self):
        hide(self.unit)
        hide(self.c)
        r = self.auth(self.teacher).get(f'/api/dashboard/courses/{self.course.pk}/tree/')
        self.assertEqual(r.status_code, 200)

        def flat(nodes):
            for n in nodes:
                yield n
                yield from flat(n['children'])
        items = {(n['kind'], n['item']['id']): n['item']['is_active'] for n in flat(r.data['items'])}
        self.assertFalse(items[('module', self.unit.pk)])
        self.assertTrue(items[('lecture', self.a.pk)])  # under the hidden unit, itself still on
        self.assertFalse(items[('lecture', self.c.pk)])
        self.assertEqual(len([k for k in items if k[0] == 'lecture']), 4)
        # staff may still open a hidden lecture from the student API (preview)
        self.assertEqual(self.auth(self.teacher).get(self.lecture_url(self.c)).status_code, 200)

    def test_staff_toggle_with_the_builder_endpoint(self):
        c = self.auth(self.teacher)
        for kind, obj in (('lectures', self.b), ('modules', self.unit), ('assessments', self.exam),
                          ('documents', self.doc)):
            r = c.patch(f'/api/dashboard/library/{kind}/{obj.pk}/', {'is_active': False}, format='json')
            self.assertEqual(r.status_code, 200, (kind, r.content))
            obj.refresh_from_db()
            self.assertFalse(obj.is_active)
            r = c.patch(f'/api/dashboard/library/{kind}/{obj.pk}/', {'is_active': True}, format='json')
            self.assertEqual(r.status_code, 200)
            obj.refresh_from_db()
            self.assertTrue(obj.is_active)

    def test_non_staff_and_staff_without_the_permission_cannot_toggle(self):
        for user in (self.student, Factory.staff(roles=['Sales'])):
            r = self.auth(user).patch(f'/api/dashboard/library/lectures/{self.b.pk}/', {'is_active': False},
                                      format='json')
            self.assertIn(r.status_code, (403, 404), user)
            self.b.refresh_from_db()
            self.assertTrue(self.b.is_active)


class StudentShapeTests(VisibilityFixture):
    def test_v1_shapes_unchanged(self):
        """The student API does not add any visibility key: hidden items are simply absent."""
        data = self.tree()
        self.assertEqual(set(data), {'course_id', 'has_access', 'items', 'opened_lecture_ids', 'completed_lecture_ids',
                                    'completed_assessment_ids'})
        node = data['items'][0]
        self.assertEqual(set(node), {'placement_id', 'kind', 'order', 'item', 'children'})
        self.assertNotIn('is_active', node['item'])
        lecture = self.as_student().get(self.lecture_url(self.a)).data
        self.assertNotIn('is_active', lecture)


class HiddenStreamTests(BaseAPITest):
    """The encrypted HLS master playlist and key refuse a lecture hidden directly or through its module."""

    def setUp(self):
        super().setUp()
        self.client.defaults['HTTP_SEC_FETCH_MODE'] = 'cors'
        self.course = Factory.course(price='0')
        self.unit = Factory.module('Unit')
        Factory.place(self.unit, course=self.course)
        self.lecture = Factory.lecture(title='Streamed', video_source='UPLOAD', video_url='', video_provider='',
                                       external_video_id='')
        self.lecture.video_file.save('orig.mp4', ContentFile(b'fake-mp4'), save=False)
        hls_dir = hls.new_hls_dir(self.lecture.pk)
        default_storage.save(f'{hls_dir}/master.m3u8', ContentFile(MASTER.encode()))
        for h in (360, 480):
            default_storage.save(f'{hls_dir}/{h}/index.m3u8', ContentFile(VARIANT.encode()))
        Lecture.objects.filter(pk=self.lecture.pk).update(
            video_file=self.lecture.video_file.name, hls_status='READY', hls_dir=hls_dir,
            hls_key='00112233445566778899aabbccddeeff', hls_renditions=[360, 480])
        Factory.place(self.lecture, module=self.unit)
        self.student = Factory.school_student()

    def base(self):
        r = self.auth(self.student).get(f'/api/courses/{self.course.pk}/lectures/{self.lecture.pk}/')
        self.assertEqual(r.status_code, 200)
        url = r.data['video']['hls'].split('testserver', 1)[1]
        self.client.force_authenticate(user=None)
        return url.rsplit('/', 1)[0]

    def test_hidden_lecture_stream_and_key_refused(self):
        base = self.base()
        self.assertEqual(self.client.get(f'{base}/master.m3u8').status_code, 200)
        hide(self.lecture)
        self.assertEqual(self.client.get(f'{base}/master.m3u8').status_code, 404)
        self.assertEqual(self.client.get(f'{base}/key').status_code, 404)

    def test_hidden_module_stream_and_key_refused(self):
        base = self.base()
        hide(self.unit)
        self.assertEqual(self.client.get(f'{base}/master.m3u8').status_code, 404)
        self.assertEqual(self.client.get(f'{base}/key').status_code, 404)
