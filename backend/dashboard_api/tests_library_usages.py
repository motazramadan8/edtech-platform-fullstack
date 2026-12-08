"""The library's "used in N": GET /dashboard/library/<kind>/<id>/usages/ lists where an item is used, and
"remove from here" is the course builder's own DELETE /dashboard/placements/<id>/ (same permission, now logged)."""
from courses.models import ContentPlacement, Lecture
from core.testing import BaseAPITest, Factory


class UsagesFixture(BaseAPITest):
    """Lesson L sits at the root of course A, inside unit U (placed in courses A and B), and inside unit V (library
    only). Course B is not published, unit U is hidden."""

    def setUp(self):
        super().setUp()
        self.a = Factory.course(title='Course A')
        self.b = Factory.course(title='Course B', active=False)
        self.u = Factory.module('Unit U', is_active=False)
        self.v = Factory.module('Unit V')
        self.lesson = Factory.lecture('Lesson L')
        Factory.place(self.u, course=self.a, order=0)
        Factory.place(self.u, course=self.b, order=0)
        self.at_root = Factory.place(self.lesson, course=self.a, order=1)
        self.in_u = Factory.place(self.lesson, module=self.u, order=0)
        self.in_v = Factory.place(self.lesson, module=self.v, order=0)
        self.owner = Factory.staff(superuser=True)
        self.manager = Factory.staff(roles=['Content Manager'])
        self.teacher = Factory.staff(roles=['Teacher'])
        self.sales = Factory.staff(roles=['Sales'])

    def usages(self, user, obj=None, kind='lectures'):
        obj = obj or self.lesson
        return self.auth(user).get(f'/api/dashboard/library/{kind}/{obj.pk}/usages/')


class UsagesListTests(UsagesFixture):
    def test_one_row_per_placement_with_course_unit_and_path(self):
        r = self.usages(self.manager)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['count'], 3)
        rows = {row['placement_id']: row for row in r.data['results']}
        self.assertEqual(list(rows)[0], self.at_root.pk)   # course roots first
        root = rows[self.at_root.pk]
        self.assertEqual(root['course'], {'id': self.a.pk, 'title': 'Course A', 'is_active': True})
        self.assertIsNone(root['unit'])
        self.assertEqual(root['path'], ['Course A'])
        in_u = rows[self.in_u.pk]
        self.assertIsNone(in_u['course'])
        self.assertEqual(in_u['unit']['id'], self.u.pk)
        self.assertEqual([c['id'] for c in in_u['courses']], [self.a.pk, self.b.pk])
        self.assertEqual(in_u['path'], ['Course A', 'Unit U'])
        in_v = rows[self.in_v.pk]
        self.assertEqual(in_v['courses'], [])
        self.assertEqual(in_v['path'], ['Unit V'])

    def test_count_matches_the_library_usage_count(self):
        listed = self.auth(self.manager).get('/api/dashboard/library/lectures/').data['results']
        row = next(x for x in listed if x['id'] == self.lesson.pk)
        self.assertEqual(row['usage_count'], self.usages(self.manager).data['count'])

    def test_hidden_places_and_items_are_listed_and_marked(self):
        rows = {row['placement_id']: row for row in self.usages(self.manager).data['results']}
        self.assertTrue(rows[self.in_u.pk]['hidden'])
        self.assertEqual(rows[self.in_u.pk]['hidden_by'], 'unit')
        self.assertFalse(rows[self.at_root.pk]['hidden'])
        self.assertFalse(rows[self.in_u.pk]['courses'][1]['is_active'])   # course B, not published: listed
        Lecture.objects.filter(pk=self.lesson.pk).update(is_active=False)
        r = self.usages(self.manager)
        self.assertEqual(r.data['count'], 3)
        self.assertTrue(all(row['hidden_by'] == 'item' for row in r.data['results']))

    def test_hidden_unit_is_listed_for_a_unit(self):
        r = self.usages(self.manager, self.u, kind='modules')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(sorted(row['course']['id'] for row in r.data['results']), [self.a.pk, self.b.pk])
        self.assertTrue(all(row['hidden_by'] == 'item' for row in r.data['results']))

    def test_permission_is_the_library_view_permission(self):
        self.assertEqual(self.usages(self.sales).status_code, 403)      # no courses.view_lecture
        self.assertEqual(self.usages(self.teacher).status_code, 200)    # may view the library
        self.client.force_authenticate(user=None)
        self.assertIn(self.client.get(f'/api/dashboard/library/lectures/{self.lesson.pk}/usages/').status_code,
                      (401, 403))

    def test_can_remove_follows_the_placement_removal_rules(self):
        rows = {row['placement_id']: row for row in self.usages(self.manager).data['results']}
        self.assertTrue(all(row['can_remove'] for row in rows.values()))
        # a teacher: no courses.change_course (course root), and the units are not theirs
        rows = {row['placement_id']: row for row in self.usages(self.teacher).data['results']}
        self.assertFalse(any(row['can_remove'] for row in rows.values()))
        self.v.created_by = self.teacher
        self.v.save(update_fields=['created_by'])
        rows = {row['placement_id']: row for row in self.usages(self.teacher).data['results']}
        self.assertTrue(rows[self.in_v.pk]['can_remove'])
        self.assertFalse(rows[self.at_root.pk]['can_remove'])

    def test_no_placements(self):
        alone = Factory.lecture('Alone')
        r = self.usages(self.manager, alone)
        self.assertEqual((r.data['count'], r.data['results']), (0, []))


class RemoveFromHereTests(UsagesFixture):
    def remove(self, user, placement):
        return self.auth(user).delete(f'/api/dashboard/placements/{placement.pk}/')

    def test_removes_the_placement_only_and_writes_the_staff_log(self):
        with self.assertLogs('security', 'INFO') as logs:
            r = self.remove(self.manager, self.at_root)
        self.assertEqual(r.status_code, 204)
        self.assertFalse(ContentPlacement.objects.filter(pk=self.at_root.pk).exists())
        self.assertTrue(Lecture.objects.filter(pk=self.lesson.pk).exists())   # the library item stays
        line = next(x for x in logs.output if 'event=placement_removed' in x)
        for part in (f'user_id={self.manager.pk}', f'placement={self.at_root.pk}', 'kind=lecture',
                     f'target={self.lesson.pk}', f'course={self.a.pk}', 'parent_module=-'):
            self.assertIn(part, line)
        self.assertEqual(self.usages(self.manager).data['count'], 2)

    def test_refused_without_the_permission_and_nothing_logged(self):
        with self.assertNoLogs('security', 'INFO'):
            self.assertEqual(self.remove(self.teacher, self.at_root).status_code, 403)   # no change_course
            self.assertEqual(self.remove(self.sales, self.at_root).status_code, 403)
        self.assertTrue(ContentPlacement.objects.filter(pk=self.at_root.pk).exists())

    def test_inside_a_unit_needs_the_unit(self):
        self.assertEqual(self.remove(self.teacher, self.in_v).status_code, 403)
        self.v.created_by = self.teacher
        self.v.save(update_fields=['created_by'])
        with self.assertLogs('security', 'INFO') as logs:
            self.assertEqual(self.remove(self.teacher, self.in_v).status_code, 204)
        self.assertTrue(any(f'parent_module={self.v.pk}' in x and 'course=-' in x for x in logs.output))
