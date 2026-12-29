"""Lecture watch progress, completion, study time, weekly goal, next lesson and averages (courses.progress)."""
from datetime import timedelta
from unittest import mock

from django.utils import timezone

from core.testing import BaseAPITest, Factory
from courses.models import LectureOpening, LectureProgress, StudyDay, WatchBeat


class ProgressTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.l1 = Factory.lecture(title='L1')
        self.l2 = Factory.lecture(title='L2')
        for lec in (self.l1, self.l2):
            lec.duration_seconds = 100
            lec.save(update_fields=['duration_seconds'])
        Factory.place(self.l1, course=self.course, order=0)
        Factory.place(self.l2, course=self.course, order=1)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)
        self.t0 = timezone.now()

    def beat(self, lecture, position, at_seconds):
        with mock.patch('django.utils.timezone.now', return_value=self.t0 + timedelta(seconds=at_seconds)):
            return self.client.post(f'/api/courses/{self.course.pk}/lectures/{lecture.pk}/progress/',
                                    {'position': position}, format='json')

    def play(self, at_seconds, *parts, lecture=None):
        lecture = lecture or self.l1
        with mock.patch('django.utils.timezone.now', return_value=self.t0 + timedelta(seconds=at_seconds)):
            return self.client.post(f'/api/courses/{self.course.pk}/lectures/{lecture.pk}/progress/',
                                    {'position': parts[-1][1] if parts else 0, 'segments': [list(p) for p in parts]}, format='json')

    def studied(self):   # summed: a run across local midnight splits the seconds over two StudyDay rows
        return sum(StudyDay.objects.filter(user=self.student).values_list('seconds', flat=True))

    def covered(self):
        return LectureProgress.objects.get(user=self.student, lecture=self.l1).covered

    def test_a_position_alone_counts_only_what_can_have_been_played(self):
        self.assertEqual(self.beat(self.l1, 0, 0).status_code, 200)
        self.assertEqual(self.beat(self.l1, 15, 15).data['watched_seconds'], 15)
        self.assertEqual(self.beat(self.l1, 80, 20).data['watched_seconds'], 15)   # a seek ahead: nothing is known
        self.assertEqual(self.beat(self.l1, 80, 60).data['watched_seconds'], 15)   # paused
        r = self.beat(self.l1, 90, 600)
        self.assertEqual((r.data['watched_seconds'], r.data['watched_pct'], r.data['completed']), (25, 25.0, False))
        self.assertEqual(self.studied(), 25)

    def test_at_2x_the_lesson_completes_by_watching_and_study_time_is_real_time(self):
        self.play(0)
        for i in range(3):
            r = self.play(15 * (i + 1), (30 * i, 30 * i + 30))
        self.assertEqual((r.data['watched_seconds'], r.data['completed'], r.data['completed_by']), (90, True, 'watch'))
        self.assertEqual(self.studied(), 45)

    def test_a_skipped_part_does_not_count_and_a_repeated_one_counts_once(self):
        self.play(0)
        r = self.play(15, (0, 10), (80, 85))          # played, seeked ahead, played on
        self.assertEqual(r.data['watched_seconds'], 15)
        r = self.play(30, (0, 10), (10, 15))          # went back: ten seconds again, five new ones
        self.assertEqual(r.data['watched_seconds'], 20)
        self.assertEqual(self.covered(), [[0, 15], [80, 85]])
        self.assertEqual(self.studied(), 30)
        r = self.play(400, (15, 80))                  # the skipped part, played later
        self.assertEqual((r.data['watched_seconds'], self.covered()), (85, [[0, 85]]))

    def test_no_more_video_than_twice_the_time_that_passed(self):
        self.play(0)
        r = self.play(10, (0, 100))
        self.assertEqual((r.data['watched_seconds'], r.data['completed']), (20, False))
        self.assertEqual(self.play(10, (20, 100)).data['watched_seconds'], 20)            # again at once: nothing

    def test_many_beats_at_once_earn_nothing(self):
        for i in range(20):   # forged: no time passes, each beat asks for five more seconds
            r = self.play(0, (5 * i, 5 * i + 5))
        self.assertEqual((r.data['watched_seconds'], r.data['completed'], self.studied()), (0, False, 0))
        for i in range(100):   # and spread over one second: two seconds of video, not more
            r = self.play((i + 1) / 100, (i, i + 1))
        self.assertLessEqual(r.data['watched_seconds'], 2)

    def test_gaps_between_tiny_parts_are_not_credited(self):
        self.play(0)
        r = self.play(60, *[(round(i * 1.1, 1), round(i * 1.1 + 0.1, 1)) for i in range(90)])   # forged: 9 s in 90 parts
        self.assertEqual((r.data['watched_seconds'], r.data['completed']), (9, False))

    def test_beats_that_arrive_unevenly_lose_nothing_at_2x(self):
        self.play(0)
        self.play(18, (0, 30))          # 3 s late
        self.assertEqual(self.play(30, (30, 60)).data['watched_seconds'], 60)

    def test_an_empty_part_does_not_stop_the_ones_after_it(self):
        self.play(0)
        self.assertEqual(self.play(15, (0, 5), (50, 50), (60, 70)).data['watched_seconds'], 15)

    def test_the_first_beat_of_a_lecture_has_no_time_behind_it(self):
        self.assertEqual(self.play(0, (0, 100)).data['watched_seconds'], 0)
        self.assertEqual(self.studied(), 0)

    def test_the_furthest_position_is_inside_the_video(self):
        self.beat(self.l1, 5000, 0)
        self.assertEqual(LectureProgress.objects.get(user=self.student, lecture=self.l1).max_position_seconds, 100)

    def test_parts_past_the_end_are_cut(self):
        self.play(0)
        self.assertEqual(self.play(60, (90, 130), (140, 150)).data['watched_seconds'], 10)

    def test_bad_segments_are_refused_and_nothing_is_stored(self):
        for bad in ('x', [1], [[1]], [[5, 1]], [[-1, 2]], [['a', 2]], [[True, 2]], [[0, 10 ** 9]], [[0, 1]] * 101, {'a': 1}):
            r = self.client.post(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/progress/',
                                 {'position': 1, 'segments': bad}, format='json')
            self.assertEqual(r.status_code, 400, bad)
        self.assertEqual(WatchBeat.objects.count(), 0)

    def test_every_opening_is_kept_also_without_its_student(self):
        url = f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/'
        for hours in (0, 30):
            with mock.patch('django.utils.timezone.now', return_value=self.t0 + timedelta(hours=hours)):
                self.assertEqual(self.client.get(url).status_code, 200)
        rows = LectureOpening.objects.order_by('id')
        self.assertEqual([(r.user_id, r.lecture_id, r.opened_at) for r in rows],
                         [(self.student.pk, self.l1.pk, self.t0), (self.student.pk, self.l1.pk, self.t0 + timedelta(hours=30))])
        self.assertEqual(LectureProgress.objects.get().open_count, 2)   # as before
        self.beat(self.l1, 5, 31 * 3600)   # a beat is no opening
        self.auth(Factory.staff(superuser=True)).get(url)   # staff look at a lecture, they do not study it
        self.assertEqual(rows.count(), 2)
        self.student.delete()
        self.assertEqual([r.user_id for r in LectureOpening.objects.all()], [None, None])

    def test_every_beat_is_kept_as_received_also_without_its_student(self):
        self.play(0)
        self.play(10, (0, 100))
        self.beat(self.l1, 30, 12)
        self.assertEqual(list(WatchBeat.objects.order_by('id').values_list('position', 'segments')),
                         [(0, []), (100, [[0, 100]]), (30, None)])
        self.student.delete()
        self.assertEqual(WatchBeat.objects.count(), 3)

    def test_an_earlier_total_never_goes_down(self):
        self.play(0)
        LectureProgress.objects.filter(user=self.student).update(watched_seconds=60)   # a row from before `covered`
        self.assertEqual(self.play(15, (0, 15)).data['watched_seconds'], 60)

    def test_auto_complete_at_90_percent_and_capped_at_duration(self):
        t, pos = 0, 0
        self.beat(self.l1, 0, 0)
        for _ in range(8):
            t += 15; pos += 15
            r = self.beat(self.l1, pos, t)
        self.assertEqual(r.data['watched_seconds'], 100)  # 120 s of play, capped at the 100 s duration
        self.assertTrue(r.data['completed'])

    def test_mark_complete_and_next_lesson_and_overview(self):
        self.client.get(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/')
        ov = self.client.get('/api/students/me/overview/').data
        self.assertEqual(ov['next_lesson']['lecture_id'], self.l1.pk)
        r = self.client.post(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/complete/')
        self.assertTrue(r.data['completed'])
        ov = self.client.get('/api/students/me/overview/').data
        self.assertEqual(ov['next_lesson']['lecture_id'], self.l2.pk)
        self.assertEqual(ov['lessons_completed'], 1)
        self.assertIsNone(ov['avg_pct'])
        self.assertIsNone(ov['weekly_goal'])
        detail = self.client.get(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/').data
        self.assertTrue(detail['progress']['completed'])

    def test_next_lesson_skips_courses_without_access(self):
        paid = Factory.course(price='100', title='Paid')
        lec = Factory.lecture(title='Paid L1')
        Factory.place(lec, course=paid)
        self.client.get(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/')
        LectureProgress.objects.create(user=self.student, course=paid, lecture=lec,  # e.g. an expired enrollment,
                                       last_opened_at=timezone.now() + timedelta(hours=1))  # used most recently
        from accounts import parent_views
        real = parent_views.learning_analytics
        def with_paid(user, **kw):
            data = real(user, **kw)
            data['course_progress'] = [{'course_id': paid.pk, 'total_lectures': 1, 'completion_pct': 0}] + data['course_progress']
            return data
        with mock.patch('accounts.parent_views.learning_analytics', with_paid):
            nxt = self.client.get('/api/students/me/overview/').data['next_lesson']
        self.assertEqual(nxt['course_id'], self.course.pk)
        nxt = self.client.get('/api/students/me/overview/').data['next_lesson']
        self.assertEqual(nxt['course_id'], self.course.pk)

    def test_study_day_first_beat_race_is_absorbed(self):
        from courses.progress import _add_study_seconds
        StudyDay.objects.create(user=self.student, date=timezone.localdate(), seconds=5)
        with mock.patch('courses.models.StudyDay.objects.filter') as f:
            f.return_value.update.side_effect = [0, 1]  # first update finds nothing, the retry succeeds
            _add_study_seconds(self.student, timezone.localdate(), 10)  # create hits the unique row: no 500
            self.assertEqual(f.return_value.update.call_count, 2)

    def test_weekly_goal(self):
        self.assertEqual(self.client.put('/api/students/me/goal/', {'weekly_minutes': 0}, format='json').status_code,
                         400)
        r = self.client.put('/api/students/me/goal/', {'weekly_minutes': 60}, format='json')
        self.assertEqual((r.data['weekly_minutes'], r.data['minutes_this_week'], r.data['pct']), (60, 0, 0))
        StudyDay.objects.create(user=self.student, date=timezone.localdate(), seconds=30 * 60)
        self.assertEqual(self.client.get('/api/students/me/overview/').data['weekly_goal']['pct'], 50)
        self.assertIsNone(self.client.delete('/api/students/me/goal/').data['weekly_minutes'])

    def test_access_rules(self):
        outsider_lecture = Factory.lecture(title='elsewhere')
        self.assertEqual(self.client.post(f'/api/courses/{self.course.pk}/lectures/{outsider_lecture.pk}/progress/',
                                          {'position': 5}, format='json').status_code, 404)
        self.assertEqual(self.beat(self.l1, 'abc', 0).status_code, 400)
        self.assertEqual(self.beat(self.l1, -1, 0).status_code, 400)
        staff = self.auth(Factory.staff(superuser=True))
        self.assertEqual(staff.post(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/complete/').status_code,
                         403)
        anon = self.client_class()
        self.assertIn(anon.post(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/complete/').status_code,
                      (401, 403))
        self.assertFalse(LectureProgress.objects.exclude(user=self.student).exists())
