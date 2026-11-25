"""Settings page lookups: question topics, note categories, safe delete, search, permissions."""
from accounts.roles import ROLE_ADMINISTRATOR, ROLE_SALES, ROLE_TEACHER
from core.testing import BaseAPITest, Factory
from courses.models import QuestionTopic
from settings_app.models import NoteCategory

S = '/api/dashboard/settings/'


class LookupTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.admin = Factory.staff(roles=[ROLE_ADMINISTRATOR])

    def test_question_topic_crud_usage_and_safe_delete(self):
        c = self.auth(self.admin)
        topic = c.post(f'{S}question-topics/', {'name': 'Tenses', 'name_ar': 'الأزمنة'}, format='json').data
        q = Factory.question()
        q.topic_id = topic['id']
        q.save()
        rows = c.get(f'{S}question-topics/', {'page': 1, 'search': 'أزمنة'}).data['results']
        self.assertEqual([(r['name'], r['usage_count']) for r in rows], [('Tenses', 1)])
        resp = c.delete(f'{S}question-topics/{topic["id"]}/')
        self.assertEqual((resp.status_code, resp.data['code'], resp.data['count']), (409, 'in_use', 1))
        self.assertEqual(c.patch(f'{S}question-topics/{topic["id"]}/', {'is_active': False}, format='json').status_code, 200)
        unused = QuestionTopic.objects.create(name='Unused')
        self.assertEqual(c.delete(f'{S}question-topics/{unused.id}/').status_code, 204)
        self.assertEqual(c.post(f'{S}question-topics/', {'name': 'Tenses'}, format='json').status_code, 400)  # unique

    def test_note_categories_and_notes(self):
        c = self.auth(self.admin)
        self.assertEqual(NoteCategory.objects.count(), 4)  # migrated defaults
        cat = c.post(f'{S}note-categories/', {'name_ar': 'واجبات', 'name_en': 'Homework', 'order': 9}, format='json').data
        student = Factory.school_student()
        note = c.post('/api/dashboard/student-notes/', {'student': student.id, 'category': cat['id'], 'body': 'late'},
                      format='json')
        self.assertEqual((note.status_code, note.data['category_name_en']), (201, 'Homework'))
        default = c.post('/api/dashboard/student-notes/', {'student': student.id, 'body': 'no category'}, format='json')
        self.assertEqual(default.data['category_name_en'], 'General')
        self.assertEqual(c.delete(f'{S}note-categories/{cat["id"]}/').status_code, 409)
        c.patch(f'{S}note-categories/{cat["id"]}/', {'is_active': False}, format='json')
        refused = c.post('/api/dashboard/student-notes/', {'student': student.id, 'category': cat['id'], 'body': 'x'},
                         format='json')
        self.assertEqual(refused.status_code, 400)
        profile = c.get(f'/api/dashboard/student-profiles/{student.id}/').data
        self.assertNotIn('Homework', [x['name_en'] for x in profile['note_categories']])

    def test_used_nationality_delete_is_409_not_500(self):
        student = Factory.school_student()
        nat = student.student_profile.nationality
        resp = self.auth(self.admin).delete(f'{S}nationalities/{nat.id}/')
        self.assertEqual(resp.status_code, 409)

    def test_permissions(self):
        teacher = self.auth(Factory.staff(roles=[ROLE_TEACHER]))
        self.assertEqual(teacher.post(f'{S}question-topics/', {'name': 'Vocabulary'}, format='json').status_code, 201)
        self.assertEqual(teacher.get(f'{S}note-categories/').status_code, 403)
        sales = self.auth(Factory.staff(roles=[ROLE_SALES]))
        self.assertEqual(sales.get(f'{S}question-topics/').status_code, 403)
