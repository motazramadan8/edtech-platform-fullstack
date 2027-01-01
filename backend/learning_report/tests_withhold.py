"""The small-count rule (withhold.py) against a reader who knows it: every possible case of a size is worked through, and no
document may leave only one answer for a number that it withholds. The panel's own check (reporting_agent/learning_schema.py,
a copy) must take every one of them."""
import random
from collections import defaultdict
from itertools import product
from unittest import mock

from django.test import SimpleTestCase

from learning_report import figures, withhold as wh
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
    return {'id': 1, 'title': None, 'attempts': attempts, 'retakes': retakes, **out._asdict(), 'score_sum': HIDDEN}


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


class ExamTests(SimpleTestCase):
    def test_no_side_of_an_exam_can_be_worked_out(self):
        for total in range(10, 62):
            for pass_mark in (50, None):
                reader = Reader()
                for passed, failed, ungraded in splits(total, 3):
                    if failed and pass_mark is None:
                        continue
                    out = wh.outcome(*map(of_students, (total, ungraded, passed + failed, passed, failed)), pass_mark)
                    panel._exam(row(total, out))
                    reader.add(tuple(out), (ungraded, passed + failed, passed, failed))
                self.assertEqual(reader.solved(), [], total)

    def read_everything(self, least, marks, steps, pass_mark, total):
        """A reader who has all that is sent of one exam, and knows the marks of its questions, how many steps a mark has and
        the pass mark: every possible class of `total` students, by what each of them answered. Returns the groups of 1 to
        `least` - 1 students that only one number fits."""
        kinds = list(product(*(range(0, mark * steps + 1, 1 if steps > 1 else mark) for mark in marks)))
        full, whole = [mark * steps for mark in marks], sum(marks) * steps
        behind = defaultdict(list)
        for class_ in splits(total, len(kinds)):
            def count(test):
                return sum(n for n, kind in zip(class_, kinds) if test(kind))
            passed = count(lambda kind: pass_mark is not None and sum(kind) * 100 >= pass_mark * whole)
            failed = 0 if pass_mark is None else total - passed
            sides = [count(any), count(lambda kind: sum(kind) < whole)]
            for q, most in enumerate(full):
                sides += [count(lambda kind: kind[q]), count(lambda kind: kind[q] < most)]
            out = wh.outcome(*map(of_students, (total, 0, total, passed, failed)), pass_mark)
            sent = tuple(out)
            if wh.marks_open(out, sides):
                sent += tuple(sum(n * kind[q] for n, kind in zip(class_, kinds)) for q in range(len(marks)))
            behind[sent].append((passed, failed, *sides))
        return [(sent, i) for sent, reals in behind.items() for i, n in enumerate(reals[0])
                if 0 < n < least and len({real[i] for real in reals}) < 2]

    def test_nothing_in_all_that_is_sent_of_an_exam_tells_a_small_group(self):
        for marks, most in (((1,), 40), ((1, 1), 31), ((1, 2), 31)):
            for pass_mark in (None, 50, 100):
                for total in range(10, most):
                    self.assertEqual(self.read_everything(10, marks, 1, pass_mark, total), [], (marks, pass_mark, total))

    def test_nor_with_more_questions_and_half_marks(self):
        """Too many classes for a limit of 10, so the same rule with a limit of 3 and of 4."""
        for least in (3, 4):
            with mock.patch.multiple(wh, MINIMUM=least, TINY=2 * (least - 1)):
                for marks, steps, most in (((1,), 3, 13), ((1, 1), 1, 17), ((1, 3), 1, 17), ((1, 1), 2, 9), ((1, 1, 1), 1, 10),
                                           ((1, 2, 3), 1, 10)):
                    for pass_mark in (None, 1, 40, 50, 60, 67, 100):
                        for total in range(least, most):
                            self.assertEqual(self.read_everything(least, marks, steps, pass_mark, total), [],
                                             (least, marks, steps, pass_mark, total))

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
            out = wh.outcome(group('pfu'), group('u'), group('pf'), group('p'), group('f'), 50,
                             union=lambda chosen: len(set().union(*(who[names[i]] for i in chosen))))
            panel._exam(row(len(attempts), out))
            for kinds, word in (('u', out.ungraded), ('pf', out.with_pass_mark), ('p', out.passed), ('f', out.failed)):
                if type(word) is int:
                    self.assertEqual(word, group(kinds).value)
                    self.assertFalse(group(kinds).small)


class StateTests(SimpleTestCase):
    """What a state says, through the functions that make it, with a limit of 4 in place of 10 to try every case."""

    def setUp(self):
        for name, value in (('MINIMUM', 4), ('TINY', 6)):
            patch = mock.patch.object(wh, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def solved(self, behind):
        """`behind`: what was sent -> the real groups. Those of 1 to 3 that only one number fits."""
        return [(sent, i, reals[0]) for sent, reals in behind.items() for i, n in enumerate(reals[0])
                if 0 < n < wh.MINIMUM and len({real[i] for real in reals}) < 2]

    def test_the_students_of_a_month_in_all_its_divisions(self):
        """By month of joining (one of a size that is sent, one too small for it), those who joined in the month itself, with
        and without a recording: all are parts of `active_30d`."""
        most = 13   # with more students than this the other answers are not tried, so there nothing is asked
        for joined, older in ((5, True), (6, True), (9, True), (11, True), (6, False), (11, False)):
            behind = defaultdict(list)
            for few in range(1, 4) if older else (0,):
                for one, two, new in product(range(joined + 1), range(few + 1), range(most + 5)):
                    column = [figures._active_of(of_students(joined), one)]
                    if older:
                        column.append(figures._active_of(of_students(few), two))
                    total = one + two + new
                    everyone = set(range(total))
                    for part in range(total + 1):
                        block, floor = figures.activity(everyone, set(), set(), column)
                        sides = figures._sides(part, total - part, floor)
                        real = one, joined - one, two, new, part, total - part
                        behind[(*column, block['active_30d'], *sides)].append(real)
            found = [(sent, i, real) for sent, i, real in self.solved(behind) if real[4] + real[5] <= most]
            self.assertEqual(found, [], joined)

    def test_the_active_ones_who_paid(self):
        """A part of two: of the active students, whose number may be withheld, and of those who paid."""
        for joined in (5, 8):
            behind = defaultdict(list)
            for one, new, others in product(range(joined + 1), range(12), range(10)):
                column = [figures._active_of(of_students(joined), one)]
                for part in range(one + new + 1):
                    paid = set(range(part)) | set(range(1000, 1000 + others))
                    block, _floor = figures.activity(set(range(one + new)), paid, set(), column)
                    behind[(*column, *(block[name] for name in ('active_30d', 'paid_30d', 'active_and_paid_30d')))].append(
                        (one, joined - one, new, part, one + new - part, others))
            found = [(sent, i, real) for sent, i, real in self.solved(behind) if real[2] <= 7 and real[5] <= 5]
            self.assertEqual(found, [], joined)

    def test_three_months_of_a_lecture(self):
        """Opened and completed run on. A reader who has all three months finds no small number of who came between them."""
        most, behind = 12, defaultdict(list)
        ways = [way for way in product(range(most + 4), repeat=3) if list(way) == sorted(way)]
        for opened, completed in product(ways, ways):
            if any(c > o for o, c in zip(opened, completed)):
                continue
            sent = []
            for o, c in zip(opened, completed):
                row = figures._lecture(1, {'opened': o, 'completed': c, 'reached': o}, o)
                row = figures._moved(row, row, sent)
                sent.append(figures._running(row, row))
            behind[tuple((r['opened'], r['completed']) for r in sent)].append(
                (*(b - a for way in (opened, completed) for a, b in zip(way, way[1:])), opened[2]))
        found = [(sent, i, real) for sent, i, real in self.solved(behind) if i < 4 and real[4] <= most]
        self.assertEqual(found, [])

    def test_the_months_of_a_lecture_beside_the_first_one(self):
        """`reached` is a part of two numbers that run on: of the lecture's own, and of the first lecture's."""
        for months, most, top in ((2, 9, 12), (3, 5, 7)):
            behind = defaultdict(list)
            with mock.patch.multiple(wh, MINIMUM=3, TINY=4):
                ways = [way for way in product(range(top + 1), repeat=months) if list(way) == sorted(way)]
                for opened, first in product(ways, ways):
                    for reached in ways:
                        if any(r > min(o, f) for r, o, f in zip(reached, opened, first)):
                            continue
                        sent, sent_first = [], []
                        for o, f, r in zip(opened, first, reached):
                            start = figures._lecture(1, {'opened': f, 'completed': 0, 'reached': f}, f)
                            row = figures._lecture(2, {'opened': o, 'completed': 0, 'reached': r}, f)
                            start = figures._moved(start, start, sent_first)
                            row = figures._moved(row, start, sent)
                            sent.append(figures._running(row, start))
                            sent_first.append(figures._running(start, start))
                        behind[tuple((a['opened'], a['reached'], b['opened']) for a, b in zip(sent, sent_first))].append(
                            (*(b - a for way in (opened, first, reached) for a, b in zip(way, way[1:])), max(opened[-1], first[-1])))
                found = [(sent, i, real) for sent, i, real in self.solved(behind) if i < len(real) - 1 and real[-1] <= most]
            self.assertEqual(found[:6], [], (months, len(found)))

    def test_a_running_number_moves_by_nothing_or_by_enough(self):
        self.assertTrue(wh.still_open({'a': 20, 'b': HIDDEN}, [{'a': 20, 'b': 19}, {'a': SMALL}, {}]))
        self.assertFalse(wh.still_open({'a': 23}, [{'a': 20}]))
        self.assertFalse(wh.still_open({'a': 20}, [{'a': 23}]))
        self.assertFalse(wh.still_open({'a': 30}, [{'a': 28}, {'a': HIDDEN}]))
        self.assertTrue(wh.still_open({'a': 24}, [{'a': 20}]))
