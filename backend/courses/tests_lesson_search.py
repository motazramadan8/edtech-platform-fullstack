"""In-lesson search (courses.lesson_search)."""
from core.testing import BaseAPITest, Factory
from courses.lesson_search import fold
from courses.models import Document


class LessonSearchTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.lecture = Factory.lecture(title='المضارع البسيط Present Simple')
        self.lecture.description = 'نشرح هنا متى نستخدم المُضارِع البسيط مع أمثلة كثيرة.'
        self.lecture.save(update_fields=['description'])
        Factory.place(self.lecture, course=self.course, order=0)
        self.doc = Document.objects.create(title='ملخص المضارع البسيط')
        Factory.place(self.doc, course=self.course, order=1)
        other = Factory.course(title='Other')
        self.far = Document.objects.create(title='ملخص المضارع في كورس آخر')
        Factory.place(self.far, course=other)
        self.client = self.auth(Factory.school_student())

    def search(self, q):
        return self.client.get(f'/api/courses/{self.course.pk}/lectures/{self.lecture.pk}/search/', {'q': q})

    def test_fold(self):
        self.assertEqual(fold('المُضارِع'), fold('المضارع'))
        self.assertEqual(fold('أمثلة'), fold('امثله'))

    def test_finds_title_description_and_nearby_documents_only(self):
        r = self.search('مضارع')
        self.assertEqual(r.status_code, 200)
        types = [x['type'] for x in r.data['results']]
        self.assertIn('lecture_title', types)
        self.assertIn('lecture_description', types)  # matched despite the tashkeel in the text
        doc_ids = [x['id'] for x in r.data['results'] if x['type'].startswith('document')]
        self.assertEqual(doc_ids, [self.doc.pk])  # never a document from another course
        hit = next(x for x in r.data['results'] if x['type'] == 'lecture_description')
        self.assertEqual(fold(hit['text'][hit['match_start']:hit['match_start'] + hit['match_length']]),
                         fold('مضارع'))

    def test_chapters_only_while_the_module_is_on(self):
        from interactive.models import LectureChapter
        LectureChapter.objects.create(lecture=self.lecture, title='أمثلة على المضارع', start_seconds=95)
        from unittest import mock
        with mock.patch('courses.lesson_search.enabled_features', return_value=frozenset()):
            self.assertNotIn('chapter', [x['type'] for x in self.search('امثله').data['results']])
        with mock.patch('courses.lesson_search.enabled_features', return_value=frozenset({'lecture_chapters'})):
            hits = [x for x in self.search('امثله').data['results'] if x['type'] == 'chapter']
        self.assertEqual(hits[0]['start_seconds'], 95)

    def test_validation_and_access(self):
        self.assertEqual(self.search('م').status_code, 400)
        self.assertEqual(self.search('x' * 101).status_code, 400)
        self.assertEqual(self.search('\u064b\u064b').status_code, 400)  # only tashkeel: folds to nothing
        self.assertEqual(self.search('\u0640\u0640\u0640').status_code, 400)  # only tatweel

    def test_empty_folded_query_never_matches_or_crashes(self):
        from courses.lesson_search import _find
        self.assertIsNone(_find('', '\u064b\u064b'))
        self.assertIsNone(_find('نص', '\u064b'))

    def test_access(self):
        outside = Factory.lecture(title='elsewhere')
        r = self.client.get(f'/api/courses/{self.course.pk}/lectures/{outside.pk}/search/', {'q': 'el'})
        self.assertEqual(r.status_code, 404)
        self.assertIn(self.client_class().get(f'/api/courses/{self.course.pk}/lectures/{self.lecture.pk}/search/',
                                              {'q': 'مضارع'}).status_code, (401, 403))
