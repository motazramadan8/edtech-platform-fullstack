"""The small-count rule (withhold.py) against a reader who knows it: every possible case of a size is worked through, and no
document may leave only one answer for a number that it withholds. The panel's own check (reporting_agent/learning_schema.py,
a copy) must take every one of them."""
import random
from collections import defaultdict
from itertools import product

from django.test import SimpleTestCase

from learning_report import withhold as wh
from learning_report.withhold import HIDDEN, SMALL, Group, of_students
from reporting_agent import learning_schema as panel

WORDS = (SMALL, HIDDEN)


def splits(total, parts):
    if parts == 1:
        yield (total,)
        return
    for first in range(total + 1):
        for rest in splits(total - first, parts - 1):
            yield (first, *rest)


class Reader:
    """Collects which real numbers stand behind each answer, then asks whether a withheld one is known."""

    def __init__(self):
        self.behind = defaultdict(list)

    def add(self, answer, real):
        self.behind[answer].append(real)

    def solved(self):
        return [(answer, i, reals[0]) for answer, reals in self.behind.items()
                for i, word in enumerate(answer) if word in WORDS and len({real[i] for real in reals}) < 2]


def row(attempts, out, retakes=0):
    return {'id': 1, 'title': None, 'attempts': attempts, 'retakes': retakes, **out._asdict()}


class SplitTests(SimpleTestCase):
    def test_two_sides_are_said_as_the_contract_says(self):
        """`said()` of the panel's own tests."""
        for total in range(10, 60):
            for passed in range(total + 1):
                sides = passed, total - passed
                want = sides
                if 0 not in sides and min(sides) < 10:
                    want = (HIDDEN, HIDDEN) if total <= 18 else tuple(SMALL if s < 10 else HIDDEN for s in sides)
                self.assertEqual(tuple(wh.split([of_students(s) for s in sides])), want, sides)

    def check(self, total, parts):
        reader = Reader()
        for real in splits(total, parts):
            answer = tuple(wh.split([of_students(n) for n in real]))
            panel._parts(total, list(answer))
            self.assertFalse(any(type(a) is int and 0 < a < 10 for a in answer), real)
            self.assertTrue(all(a == r for a, r in zip(answer, real) if type(a) is int))
            reader.add(answer, real)
        self.assertEqual(reader.solved(), [], f'{parts} parts of {total}')

    def test_no_part_can_be_worked_out(self):
        for total in range(10, 75):
            self.check(total, 2)
            self.check(total, 3)
        for total in range(10, 46):
            self.check(total, 4)

    def test_nor_of_six_bands(self):
        for total in (10, 14, 18, 19, 20):
            self.check(total, 6)

    def test_the_two_cases_the_plain_rule_gives_away(self):
        """Nine withheld with the next smallest, ten, beside another ten; and three nines beside a ten."""
        self.assertEqual(wh.split([of_students(n) for n in (9, 10, 10, 30)]), [HIDDEN] * 4)
        self.assertEqual(wh.split([of_students(n) for n in (9, 9, 9, 10)]), [HIDDEN] * 4)

    def test_attempts_of_few_students_are_withheld_however_many_they_are(self):
        few, many = Group(30, 4), Group(40, 25)
        self.assertEqual(wh.split([few, many]), [SMALL, HIDDEN])
        # two such parts are still fewer than 10 students together: the third goes with them
        self.assertEqual(wh.split([few, Group(20, 3), many]), [SMALL, SMALL, HIDDEN])
        # everybody is on a small side, and nobody is under 10 attempts: the panel takes no "<10" for both
        both = wh.split([Group(30, 6), Group(25, 7)], union=lambda chosen: 12)
        self.assertEqual(both, [HIDDEN, HIDDEN])
        panel._parts(55, both)


class BesideTests(SimpleTestCase):
    def test_no_part_of_one_whole_can_be_worked_out(self):
        for whole in range(0, 60):
            reader = Reader()
            for part in range(whole + 1):
                sent = wh.alone(of_students(whole)), wh.beside(of_students(part), (of_students(whole), of_students(whole - part)))
                panel._part(sent[1], sent[0])
                panel._group(sent[0], [sent[1]])
                reader.add(sent, (whole, part))
            if whole >= 10:
                self.assertEqual(reader.solved(), [], whole)

    def test_nor_of_two_wholes(self):
        for first, second in product((0, 3, 9, 10, 11, 17, 18, 19, 20, 27, 28, 40, 41, 48, 49, 60), repeat=2):
            reader = Reader()
            for part in range(min(first, second) + 1):
                wholes = [(of_students(w), of_students(w - part)) for w in (first, second)]
                word = wh.beside(of_students(part), *wholes)
                for whole, _rest in wholes:
                    panel._part(word, wh.alone(whole))
                reader.add((word,), (part,))
            self.assertEqual(reader.solved(), [], (first, second))

    def test_nobody_of_a_small_group_is_not_said_either(self):
        nine = of_students(9)
        self.assertEqual(wh.beside(of_students(0), (nine, nine)), SMALL)
        self.assertEqual(wh.beside(of_students(0), (nine, nine), (of_students(12), of_students(12))), HIDDEN)


class OutcomeTests(SimpleTestCase):
    def outcomes(self, total, pass_mark=50, score=0):
        for passed, failed, ungraded in splits(total, 3):
            p, f, u = of_students(passed), of_students(failed), of_students(ungraded)
            if pass_mark is None:
                if failed:
                    continue
                out = wh.outcome(of_students(total), u, p, of_students(0), of_students(0), score, None)
            else:
                out = wh.outcome(of_students(total), u, of_students(passed + failed), p, f, score, pass_mark)
            yield (ungraded, passed + failed, passed, failed), out

    def test_no_side_of_an_exam_can_be_worked_out(self):
        for total in range(10, 62):
            reader = Reader()
            for real, out in self.outcomes(total):
                panel._exam(row(total, out._replace(score_sum=HIDDEN)))
                reader.add(out[:4], real)
            self.assertEqual(reader.solved(), [], total)

    def test_the_sum_of_the_scores_gives_nothing_away(self):
        """The reader also knows the pass mark, and that no score is under 0 or over 100."""
        chance = random.Random(7)
        for _ in range(400):
            total, mark = chance.randint(10, 45), chance.choice((1, 50, 60, 100))
            score = chance.randint(0, total * wh.FULL)
            if chance.random() < 0.5:   # near the edges, where a sum says most
                score = max(0, min(total * wh.FULL, chance.choice((0, total * wh.FULL)) + chance.randint(-60_000, 60_000)))
            reader = Reader()
            for real, out in self.outcomes(total, mark, score):
                _u, _w, passed, failed = real
                if not mark * 100 * passed <= score <= wh.FULL * passed + (mark * 100 - 1) * failed:
                    continue   # no such exam
                panel._exam(row(total, out))
                if type(out.score_sum) is int:
                    reader.add(out, (*real, score))
            self.assertEqual(reader.solved(), [], (total, mark, score))

    def test_nor_that_the_sum_is_withheld(self):
        """Without the sum, any sum may be behind it."""
        for total, mark in ((10, 50), (18, 60), (19, 50), (28, 50), (29, 90), (40, 50)):
            reader = Reader()
            for score in range(0, total * wh.FULL + 1, 5_000):
                for real, out in self.outcomes(total, mark, score):
                    if (mark * 100 * real[2] <= score <= wh.FULL * real[2] + (mark * 100 - 1) * real[3]
                            and out.score_sum in WORDS):
                        reader.add(out[:4], real)
            self.assertEqual(reader.solved(), [], (total, mark))

    def test_nor_when_the_exam_has_no_pass_mark(self):
        for total in range(10, 50):
            no_sum = Reader()   # the reader does not see the sum: any sum may be behind it
            for score in [0, 90_000, 91_000, *((total - few) * wh.FULL for few in range(10))]:
                reader = Reader()
                for real, out in self.outcomes(total, None, score):
                    if score > (total - real[0]) * wh.FULL:
                        continue   # no such exam
                    panel._exam(row(total, out))
                    (reader if type(out.score_sum) is int else no_sum).add((out.ungraded,), (real[0],))
                self.assertEqual(reader.solved(), [], (total, score))
            self.assertEqual(no_sum.solved(), [], total)

    def test_one_who_failed_is_not_told_by_the_sum(self):
        """30 attempts, pass mark 50, 29 with 100 and one with 20: only one can have failed."""
        out = wh.outcome(Group(30, 30), Group(0, 0), Group(30, 30), Group(29, 29), Group(1, 1), 292_000, 50)
        self.assertEqual(out, (0, 30, HIDDEN, SMALL, HIDDEN))
        out = wh.outcome(Group(30, 30), Group(0, 0), Group(30, 30), Group(26, 26), Group(4, 4), 210_000, 50)
        self.assertEqual(out.score_sum, 210_000)

    def test_exams_with_retakes_are_taken_by_the_panel(self):
        """Random students with several attempts each, so the two sides of a count share students."""
        chance = random.Random(3)
        for _ in range(3000):
            attempts = [(chance.randint(1, chance.choice((10, 12, 30))), chance.choice('pppffu'))
                        for _ in range(chance.randint(10, 60))]
            who = {k: {s for s, kind in attempts if kind in k} for k in ('p', 'f', 'u', 'pf', 'pfu')}
            if len(who['pfu']) < 10:
                continue

            def group(kinds):
                return Group(sum(kind in kinds for _s, kind in attempts), len(who[kinds]))
            names = 'pfu'
            out = wh.outcome(group('pfu'), group('u'), group('pf'), group('p'), group('f'), 0, 50,
                             union=lambda chosen: len(set().union(*(who[names[i]] for i in chosen))))
            panel._exam(row(len(attempts), out._replace(score_sum=HIDDEN)))
            for kinds, word in (('u', out.ungraded), ('pf', out.with_pass_mark), ('p', out.passed), ('f', out.failed)):
                if type(word) is int:
                    self.assertEqual(word, group(kinds).value)
                    self.assertFalse(group(kinds).small)


class QuestionTests(SimpleTestCase):
    def test_answered_never_says_how_many_wait_for_a_mark(self):
        for attempts in range(10, 45):
            reader = Reader()
            for answered in range(1, attempts + 1):
                got = wh.question(of_students(answered), of_students(attempts - answered), 100, 400, answered, answered)
                if got is None:   # no row: the document says that questions are left out
                    reader.add((HIDDEN,), (answered,))
                else:
                    reader.add((got.answered,), (answered,))
            self.assertEqual(reader.solved(), [], attempts)

    def test_a_small_side_has_a_name_only_where_it_stays_open(self):
        for answered in range(10, 40):
            reader = Reader()
            for earners in range(answered + 1):
                losers = answered - earners
                got = wh.question(of_students(answered), of_students(0), earners * 100, answered * 100, earners, losers)
                panel._question({'id': 1, 'exam_id': 1, **got._asdict()})
                reader.add((got.marks_earned, got.small_side), (earners, 0))
            self.assertEqual(reader.solved(), [], answered)
        self.assertEqual(wh.question(of_students(11), of_students(0), 100, 1100, 1, 10), (11, HIDDEN, 1100, None))
        self.assertEqual(wh.question(of_students(30), of_students(0), 2900, 3000, 29, 1), (30, HIDDEN, 3000, 'lost'))
