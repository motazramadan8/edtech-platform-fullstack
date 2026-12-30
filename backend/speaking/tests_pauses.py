"""The student's pauses against the teacher's marks (speaking/pauses.py): the judging, what is kept and who sees it."""
from django.conf import settings
from django.test import SimpleTestCase, override_settings

from courses.grading import family_records
from courses.models import AssessmentAttempt

from . import pauses, rhythm
from .models import PronunciationGuide, SpeakingAttempt, SpeakingConfig
from .tests import ON, _Base
from .tests_guide import TEXT, flags

WORDS = rhythm.split_words(TEXT)
MARKS = [{'after': 2, 'mark': 'short_pause'}, {'after': 6, 'mark': 'link'}, {'after': 8, 'mark': 'long_pause'},
         {'after': 9, 'mark': 'end'}]
SHOWN = override_settings(AI_SPEAKING={**settings.AI_SPEAKING, 'SHOW_PAUSES': True})


def answer(said=None, words=len(WORDS), version=1):
    said = said or {}
    return {'rhythm_version': version, 'rhythm_score': 50, 'rhythm': [
        {'index': i, 'mark': None, 'status': 'matched', 'pause_ms': None if i == words - 1 else said.get(i, 30),
         'azure_break': None} for i in range(words)]}


class ReadAndCompareTests(SimpleTestCase):
    def test_reads_the_pause_after_each_word(self):
        self.assertEqual(pauses.read(answer({2: 420.0}, words=4)), [30, 30, 420, None])

    def test_an_answer_it_cannot_read_is_nothing(self):
        broken = answer()
        broken['rhythm'][1]['index'] = 5
        for value in ({}, answer(version=2), {'rhythm_version': 1, 'rhythm': None},
                      {'rhythm_version': 1, 'rhythm': []}, {'rhythm_version': 1, 'rhythm': ['x']}, broken):
            self.assertIsNone(pauses.read(value), value)
        odd = answer(words=3)
        odd['rhythm'][0]['pause_ms'], odd['rhythm'][1]['pause_ms'] = True, -5
        self.assertEqual(pauses.read(odd), [None, None, None])

    def test_kept_only_when_it_counts_the_words_as_we_do(self):
        self.assertEqual(pauses.stored([1, 2], 'two words'), {'pauses': {'words': ['two', 'words'], 'ms': [1, 2]}})
        self.assertEqual(pauses.stored([1], 'two words'), {})
        self.assertEqual(pauses.stored(None, 'two words'), {})

    def judged(self, mark, ms):
        out = pauses.compare([{'after': 0, 'mark': mark}], ['a', 'b'], {'words': ['a', 'b'], 'ms': [ms, None]})
        return None if out is None else out['marks'][0]['ok']

    def test_the_limits(self):
        for mark in ('short_pause', 'long_pause', 'end'):
            self.assertEqual((self.judged(mark, 199), self.judged(mark, 200)), (False, True), mark)
        self.assertEqual((self.judged('link', 399), self.judged('link', 400)), (True, False))
        self.assertIsNone(self.judged('link', None))

    def test_a_mark_that_cannot_be_judged_stays_without_a_verdict(self):
        kept = {'words': WORDS, 'ms': pauses.read(answer({2: 500, 6: 500}))}
        out = pauses.compare(MARKS, WORDS, kept)
        self.assertEqual([m['ok'] for m in out['marks']], [True, False, False, None])   # the last word: nothing follows
        self.assertIsNone(pauses.compare(MARKS, ['other'], kept))
        self.assertIsNone(pauses.compare(MARKS, WORDS, [1, 2]))
        self.assertIsNone(pauses.compare([], WORDS, kept))


class StudentPausesTests(_Base):
    def setUp(self):
        super().setUp()
        SpeakingConfig.objects.filter(question=self.q).update(reference_text=TEXT)
        self.guide = PronunciationGuide.objects.create(question=self.q, words=WORDS, rhythm={'marks': MARKS})

    def run(self, result=None):
        with ON, SHOWN, flags(pronunciation_reference=True):
            return super().run(result)

    def marked(self, **extra):
        pk = self.record().json()['id']
        sa = SpeakingAttempt.objects.get(pk=pk)
        self.finish(sa, result={**self.fake.result, **answer({2: 500, 6: 500}), **extra})
        sa.refresh_from_db()
        return sa

    def recording(self, sa):
        self.client.force_authenticate(self.student)
        return self.client.get(f'{self.rec_url}{sa.pk}/').json()

    def test_kept_and_shown_with_the_result(self):
        sa = self.marked()
        self.assertEqual(sa.result['pauses']['ms'][2], 500)
        found = self.recording(sa)['pauses']
        self.assertEqual((found['words'], [m['ok'] for m in found['marks']]), (WORDS, [True, False, False, None]))

    def test_an_older_service_answer_changes_nothing(self):
        sa = self.marked(rhythm=None, rhythm_version=None)
        self.assertNotIn('pauses', sa.result)
        self.assertNotIn('pauses', self.recording(sa))

    def test_nothing_with_either_switch_off_or_marks_of_another_text(self):
        sa = self.marked()
        with flags(pronunciation_reference=False):
            self.assertNotIn('pauses', self.recording(sa))
        with override_settings(AI_SPEAKING={**settings.AI_SPEAKING, 'SHOW_PAUSES': False}):
            self.assertNotIn('pauses', self.recording(sa))
        SpeakingConfig.objects.filter(question=self.q).update(reference_text=TEXT + ' today')
        self.assertNotIn('pauses', self.recording(sa))
        PronunciationGuide.objects.update(words=WORDS + ['today'])   # marked again for the new text: still another text
        self.assertNotIn('pauses', self.recording(sa))

    def test_in_the_results_for_the_student_only_and_when_the_guide_may_show(self):
        sa = self.marked()
        self.assertEqual(self.submit(sa.pk).status_code, 201)
        attempt = AssessmentAttempt.objects.get()

        def of(records):
            return next(r for r in records if r['id'] == self.q.pk)['speaking']

        self.client.force_authenticate(self.student)
        self.assertIn('pauses', of(self.client.get(f'/api/students/me/results/{attempt.pk}/').json()['records']))
        self.assertNotIn('pauses', of(family_records(attempt)))   # a parent: the text speaks to the student
        PronunciationGuide.objects.update(show_when='WITH_DETAILS')
        self.assertIn('pauses', of(family_records(attempt, own=True)))   # handed in
