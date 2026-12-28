"""The pronunciation guide of a SPEAKING question: its rules, its staff API, and that it is off by default."""
from core.feature_flags import flags
from core.testing import Factory
from accounts.roles import ROLE_TEACHER
from courses.models import Question

from . import rhythm
from .models import PronunciationGuide, SpeakingAttempt, SpeakingConfig
from .tests import OFF, ON, _Base, audio

TEXT = 'I would like to book a table for two, please.'
RHYTHM = {'marks': [{'after': 8, 'mark': 'long_pause'}, {'after': 2, 'mark': 'short_pause'}, {'after': 6, 'mark': 'link'},
                    {'after': 9, 'mark': 'end'}],
          'notes': [{'index': 6, 'hint': 'TAY-bul', 'ipa': 'ˈteɪ.bəl', 'syllables': ['ta', 'ble'], 'stress': 0}],
          'count_in_fluency': False}


class RhythmRulesTests(_Base):
    words = rhythm.split_words(TEXT)

    def test_words_are_numbered_as_the_service_does(self):
        self.assertEqual((len(self.words), self.words[6], self.words[8], self.words[9]), (10, 'table', 'two,', 'please.'))
        self.assertEqual(rhythm.split_words(' well-known —  a  ... fact\n'), ['well-known', 'a', 'fact'])
        self.assertEqual(rhythm.split_words('أهلاً بيك!'), ['أهلاً', 'بيك!'])

    def test_the_board_is_valid(self):
        self.assertEqual(rhythm.errors(RHYTHM, self.words), [])
        self.assertEqual(rhythm.errors({}, self.words), [])

    def test_every_mistake_has_its_place_and_code(self):
        note = RHYTHM['notes'][0]
        cases = [
            ({'marks': [{'after': 10, 'mark': 'link'}]}, 'marks[0].after', 'no_such_word'),
            ({'marks': [{'after': 1, 'mark': 'link'}, {'after': 1, 'mark': 'end'}]}, 'marks[1].after', 'repeated'),
            ({'marks': [{'after': 1, 'mark': 'breath'}]}, 'marks[0].mark', 'unknown_mark'),
            ({'marks': [{'after': 9, 'mark': 'link'}]}, 'marks[0].mark', 'only_end_here'),
            ({'marks': [{'after': True, 'mark': 'link'}]}, 'marks[0].after', 'wrong_type'),
            ({'marks': ['x']}, 'marks[0]', 'wrong_type'),
            ({'marks': 'x'}, 'marks', 'wrong_type'),
            ({'notes': [{'index': 6}]}, 'notes[0]', 'empty_note'),
            ({'notes': [{**note, 'hint': 'x' * 41}]}, 'notes[0].hint', 'too_long'),
            ({'notes': [{**note, 'ipa': '/x/'}]}, 'notes[0].ipa', 'wrong_type'),
            ({'notes': [{**note, 'syllables': ['ta', 'bel']}]}, 'notes[0].syllables', 'syllables_do_not_match'),
            ({'notes': [{**note, 'stress': 2}]}, 'notes[0].stress', 'no_such_syllable'),
            ({'notes': [{'index': 6, 'syllables': ['ta', 'ble']}]}, 'notes[0]', 'wrong_type'),
            ({'count_in_fluency': 'yes'}, 'count_in_fluency', 'wrong_type'),
            ({'colour': 1}, '', 'wrong_type'), ([], '', 'wrong_type'),
            ({'notes': [{'index': 0, 'hint': 'x' * 33000}]}, '', 'too_big'),
        ]
        for value, path, code in cases:
            with self.subTest(code=code, path=path):
                self.assertIn({'path': path, 'code': code}, rhythm.errors(value, self.words))

    def test_syllables_spell_the_word_without_its_punctuation(self):
        self.assertEqual(rhythm.errors({'notes': [{'index': 8, 'syllables': ['Two'], 'stress': 0}]}, self.words), [])


class GuideApiTests(_Base):
    def setUp(self):
        super().setUp()
        SpeakingConfig.objects.filter(question=self.q).update(reference_text=TEXT)
        self.url = f'/api/dashboard/speaking/questions/{self.q.pk}/guide/'
        self.client.force_authenticate(self.superuser)

    def run(self, result=None):
        with ON, flags(pronunciation_reference=True):
            return super().run(result)

    def put(self, **body):
        return self.client.put(self.url, body, format='json')

    def test_off_without_the_flag_or_the_feature(self):
        with flags(pronunciation_reference=False):
            self.assertEqual(self.client.get(self.url).status_code, 404)
            self.assertEqual(self.put(rhythm=RHYTHM).status_code, 404)
        with OFF:
            self.assertEqual(self.client.get(self.url).status_code, 404)
        self.assertFalse(PronunciationGuide.objects.exists())

    def test_empty_then_saved_then_read(self):
        empty = self.client.get(self.url).json()
        self.assertEqual((len(empty['words']), empty['rhythm']['marks'], empty['show_when'], empty['audio_url'], empty['stale']),
                         (10, [], 'BEFORE', None, False))
        r = self.put(rhythm=RHYTHM, show_when='RESULT')
        self.assertEqual(r.status_code, 200, r.content)
        saved = self.client.get(self.url).json()
        self.assertEqual([m['after'] for m in saved['rhythm']['marks']], [2, 6, 8, 9])   # in the order of the text
        self.assertEqual((saved['rhythm']['notes'], saved['show_when']), (RHYTHM['notes'], 'RESULT'))
        self.assertEqual(PronunciationGuide.objects.get().updated_by, self.superuser)

    def test_a_mistake_saves_nothing(self):
        r = self.put(rhythm={'marks': [{'after': 40, 'mark': 'link'}]}, show_when=['x'])
        self.assertEqual((r.status_code, r.json()['code'], len(r.json()['errors'])), (400, 'bad_rhythm', 2))
        self.assertFalse(PronunciationGuide.objects.exists())

    def test_a_changed_text_makes_the_marks_and_the_recording_stale(self):
        self.put(rhythm=RHYTHM)
        self.client.post(f'{self.url}audio/', {'audio': audio()}, format='multipart')
        self.assertEqual([self.client.get(self.url).json()[k] for k in ('stale', 'audio_stale')], [False, False])
        SpeakingConfig.objects.filter(question=self.q).update(reference_text='I would like a chair.')
        self.assertEqual([self.client.get(self.url).json()[k] for k in ('stale', 'audio_stale')], [True, True])

    def test_the_recording(self):
        r = self.client.post(f'{self.url}audio/', {'audio': audio(seconds=4)}, format='multipart')
        self.assertEqual((r.status_code, r.json()['audio_seconds']), (200, 4.0))
        self.assertIn('/api/media/f/', r.json()['audio_url'])   # signed and short-lived, never a public file
        first = PronunciationGuide.objects.get().audio_path
        self.put(rhythm=RHYTHM)   # saving the marks keeps the recording
        self.assertEqual(PronunciationGuide.objects.get().audio_path, first)
        for bad, code in ((audio(rate=8000), 'bad_audio_format'), (audio(ctype='audio/mpeg'), 'unsupported_audio'),
                          (audio(seconds=31), 'recording_too_long'), (None, 'audio_required')):
            r = self.client.post(f'{self.url}audio/', {} if bad is None else {'audio': bad}, format='multipart')
            self.assertEqual(r.json()['code'], code)
        self.assertEqual(PronunciationGuide.objects.get().audio_path, first)
        self.assertIsNone(self.client.delete(f'{self.url}audio/').json()['audio_url'])
        self.assertEqual(len(self.client.get(self.url).json()['rhythm']['marks']), 4)   # the marks stay

    def test_single_words(self):
        url = f'{self.url}word/'
        save = lambda word, **kw: self.client.post(url, {'word': word, 'audio': audio(**kw)}, format='multipart')  # noqa: E731
        r = save('table', seconds=1)
        self.assertEqual((r.status_code, r.json()['word_audio']['table']['seconds']), (200, 1.0))
        self.assertIn('/api/media/f/', r.json()['word_audio']['table']['url'])
        self.assertEqual(set(save('Two,', seconds=1).json()['word_audio']), {'table', 'two'})   # whatever its case and punctuation
        for word, seconds, code in (('chair', 1, 'no_such_word'), ('', 1, 'no_such_word'), ('table', 6, 'recording_too_long')):
            r = save(word, seconds=seconds)
            self.assertEqual((r.status_code, r.json()['code']), (400, code))
        self.put(rhythm=RHYTHM)   # saving the marks keeps them
        self.assertEqual(set(self.client.get(self.url).json()['word_audio']), {'table', 'two'})
        SpeakingConfig.objects.filter(question=self.q).update(reference_text='A table, please.')   # by word, not by place
        self.assertEqual(set(self.client.get(self.url).json()['word_audio']), {'table'})
        self.assertEqual(self.client.delete(f'{url}?word=table').json()['word_audio'], {})

    def test_a_body_that_is_not_an_object_is_refused(self):
        self.put(rhythm=RHYTHM)
        for body in ([], [1], 'text', None, {'show_when': 'BEFORE'}):
            self.assertEqual(self.client.put(self.url, body, format='json').status_code, 400, body)
        self.assertEqual(self.client.post(f'{self.url}word/', ['table'], format='json').status_code, 400)
        self.assertEqual(len(self.client.get(self.url).json()['rhythm']['marks']), 4)   # nothing was emptied

    def test_who_may_edit(self):
        owner, other = Factory.staff(roles=[ROLE_TEACHER]), Factory.staff(roles=[ROLE_TEACHER])
        Question.objects.filter(pk=self.q.pk).update(created_by=owner)
        for user, status in ((owner, 200), (other, 403), (self.student, 403)):
            self.client.force_authenticate(user)
            self.assertEqual(self.put(rhythm=RHYTHM).status_code, status)
            self.assertEqual(self.client.post(f'{self.url}audio/', {'audio': audio()}, format='multipart').status_code, status)
            self.assertEqual(self.client.delete(f'{self.url}audio/').status_code, status)
            self.assertEqual(self.client.post(f'{self.url}word/', {'word': 'table', 'audio': audio(seconds=1)}, format='multipart').status_code, status)
            self.assertEqual(self.client.delete(f'{self.url}word/?word=table').status_code, status)

    def test_only_a_speaking_question_has_one(self):
        self.assertEqual(self.client.get(f'/api/dashboard/speaking/questions/{self.mcq.pk}/guide/').status_code, 404)


class StudentGuideTests(_Base):
    def setUp(self):
        super().setUp()
        SpeakingConfig.objects.filter(question=self.q).update(reference_text=TEXT)
        self.guide = PronunciationGuide.objects.create(question=self.q, rhythm=RHYTHM, words=rhythm.split_words(TEXT),
                                                       audio_path='speaking/references/x.wav', audio_seconds=4,
                                                       audio_words=rhythm.split_words(TEXT))

    def run(self, result=None):
        with ON, flags(pronunciation_reference=True):
            return super().run(result)

    def speaking(self):
        self.client.force_authenticate(self.student)
        data = self.client.get(f'{self.base}/').json()
        return next(q for q in data['questions'] if q['id'] == self.q.pk)['speaking']

    def test_shown_before_recording(self):
        guide = self.speaking()['guide']
        self.assertEqual([m['after'] for m in guide['rhythm']['marks']], [2, 6, 8, 9])
        self.assertEqual((guide['rhythm']['notes'], guide['audio_seconds']), (RHYTHM['notes'], 4))
        self.assertIn('/api/media/f/', guide['audio_url'])
        self.assertNotIn('count_in_fluency', guide['rhythm'])

    def test_absent_when_it_is_for_later_or_the_flag_is_off(self):
        for when in ('RESULT', 'WITH_DETAILS'):
            PronunciationGuide.objects.update(show_when=when)
            self.assertNotIn('guide', self.speaking())
        PronunciationGuide.objects.update(show_when='BEFORE')
        with flags(pronunciation_reference=False):
            self.assertNotIn('guide', self.speaking())

    def test_a_part_made_for_another_text_is_left_out(self):
        PronunciationGuide.objects.update(audio_words=['Other', 'words'])
        self.assertIsNone(self.speaking()['guide']['audio_url'])
        PronunciationGuide.objects.update(words=['Other', 'words'])
        self.assertNotIn('guide', self.speaking())   # nothing left to show

    def test_a_timed_exam_keeps_it_back_until_the_start(self):
        from courses.models import Assessment
        Assessment.objects.filter(pk=self.exam.pk).update(time_limit=20)
        self.client.force_authenticate(self.student)
        self.assertNotIn('TAY-bul', self.client.get(f'{self.base}/').content.decode())

    def test_with_the_result(self):
        PronunciationGuide.objects.update(word_audio={'table': {'path': 'speaking/references/t.wav', 'seconds': 0.8},
                                                      'chair': {'path': 'speaking/references/c.wav', 'seconds': 0.8}})
        r = self.record()
        sa = SpeakingAttempt.objects.get(pk=r.json()['id'])
        self.assertNotIn('guide', r.json())   # not marked yet
        self.finish(sa)
        url = f'{self.rec_url}{sa.pk}/'
        for when in ('BEFORE', 'RESULT'):
            PronunciationGuide.objects.update(show_when=when)
            guide = self.client.get(url).json()['guide']
            self.assertEqual((len(guide['rhythm']['marks']), set(guide['word_audio'])), (4, {'table'}))
        PronunciationGuide.objects.update(show_when='WITH_DETAILS')
        self.assertNotIn('guide', self.client.get(url).json())   # the exam still runs
        self.submit(sa.pk)
        self.assertIn('guide', self.client.get(url).json())
        self.exam.__class__.objects.filter(pk=self.exam.pk).update(results_detail='ON_RELEASE')
        self.assertNotIn('guide', self.client.get(url).json())   # it waits with the result itself
        self.exam.__class__.objects.filter(pk=self.exam.pk).update(results_detail='IMMEDIATE')
        with flags(pronunciation_reference=False):
            self.assertNotIn('guide', self.client.get(url).json())

