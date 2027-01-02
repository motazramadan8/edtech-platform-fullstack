"""The small-count rule of the daily learning document (`edtech-learning/1`): no number about fewer than 10 students leaves
the server, and none that is withheld can be worked out from the ones that are sent. Pure functions, no database.

A group is a number (`value`: students, attempts, sessions) and how many different students stand behind it. What is
sent for it is the number, `SMALL` (fewer than 10 students) or `HIDDEN` (withheld as it would give another one away; it
says nothing about the size).

The reader is taken to know these rules, so what is withheld has to stay open to one who does: whenever something is
withheld, at least two different answers give the same document (tests_withhold.py tries every one). Three places are stricter
than the panel asks, each because its rule alone could be solved: see `_open`, `marks_open` and figures.month_rest.
"""
from typing import NamedTuple

MINIMUM = 10               # students
TINY = 2 * (MINIMUM - 1)   # up to here, two groups under 10 can make up the whole
SMALL, HIDDEN = '<10', 'hidden'
FULL = 10_000              # 100%, in hundredths of a percent


class Group(NamedTuple):
    value: int
    students: int

    @property
    def small(self):
        return 0 < self.students < MINIMUM


def of_students(number):
    """A group that is counted in students."""
    return Group(number, number)


def alone(group):
    """A count that is a part of nothing else in the document."""
    return SMALL if group.small else group.value


def beside(part, *wholes):
    """A part beside each whole it belongs to. `wholes`: (the whole, the rest of it without the part), both groups.
    The wholes themselves are sent by `alone`."""
    if any(not whole.value for whole, _rest in wholes):
        return 0
    tiny = any(not whole.small and whole.value <= TINY for whole, _rest in wholes)
    if any(whole.small for whole, _rest in wholes):   # nothing is said about a small group, not even "nobody"
        return HIDDEN if tiny else SMALL
    if not part.small and not any(rest.small for _whole, rest in wholes):
        return part.value
    return SMALL if part.small and not tiny else HIDDEN


def split(parts, union=None, known_small=False):
    """The parts of a whole of 10 students or more that the reader knows (or could add up). `union(indexes)`: how many
    different students stand behind these parts together; without it nobody is in two of them.

    The small parts are withheld, and the next smallest with them until there are two of them, with 10 or more, of 10
    students or more. The word depends on what is left, not on who is small: up to 9 for each withheld part all are
    `HIDDEN`. `known_small`: the reader knows from elsewhere which part is a small one."""
    union = union or (lambda chosen: sum(parts[i].students for i in chosen))
    withheld = [i for i, part in enumerate(parts) if part.small]
    if not withheld:
        return [part.value for part in parts]
    shown = sorted((i for i, part in enumerate(parts) if part.value and not part.small), key=lambda i: (parts[i].value, i))

    def left():
        return sum(parts[i].value for i in withheld)
    while shown and (len(withheld) < 2 or left() < MINIMUM or union(withheld) < MINIMUM):
        withheld.append(shown.pop(0))
    words = left() > (MINIMUM - 1) * len(withheld) and not all(parts[i].small for i in withheld)
    smallest = parts[shown[0]].value if shown else None
    if shown and not (smallest >= left() if known_small else _open(parts, withheld, smallest, left())):
        withheld, words = withheld + shown, False
    out = [part.value for part in parts]
    for i in withheld:
        out[i] = SMALL if words and parts[i].small else HIDDEN
    return out


def _open(parts, withheld, smallest_shown, left):
    """Whether what is withheld has more than one answer for a reader who knows that the smallest part was taken: of 9,
    10, 10 and 30 the third tells that the second is 10 too, and so the first 9. If not, all parts are withheld."""
    most = (MINIMUM - 1) * len(withheld)
    if left < most:
        return True   # all of them may be small, in more than one way

    # How many sizes the one can have that is not small: under the smallest shown (one that is as big may be the one that
    # was taken, or not: the order of the parts must not tell), and with up to 9 left for the others together.
    answers = min(smallest_shown - 1, left - len(withheld) + 1) - max(MINIMUM, left - MINIMUM + 1) + 1
    if left == most:
        return answers > 0   # or all of them are 9
    big = [i for i in withheld if not parts[i].small]
    return len(big) != 1 or answers > 1


class Outcome(NamedTuple):
    """What is sent of how an exam's attempts ended."""
    ungraded: int | str
    with_pass_mark: int | str
    passed: int | str
    failed: int | str


def outcome(attempts, ungraded, graded, passed, failed, pass_mark, union=None):
    """Attempts = ungraded + graded; with a pass mark graded = passed + failed. `attempts`, a group of 10 students or more,
    is sent. `union`: as in `split`, over (passed, failed, ungraded)."""
    tiny = attempts.value <= TINY
    if pass_mark is None:   # nothing has one: that is no secret
        return Outcome(split([ungraded, graded])[0], 0, 0, 0)
    if graded.small:   # nothing is said about the few that are graded
        word = HIDDEN if tiny else SMALL
        return Outcome(HIDDEN, word, word, word)
    if ungraded.small:
        if tiny:
            return Outcome(HIDDEN, HIDDEN, HIDDEN, HIDDEN)
        p, f, u = split([passed, failed, ungraded], union, known_small=True)   # a hidden `with_pass_mark` says so
        return Outcome(u, HIDDEN, p, f)
    p, f = split([passed, failed], union)
    return Outcome(ungraded.value, graded.value, p, f)


def marks_open(out, sides):
    """Whether the marks of an exam are sent: all of them (the sum of the scores and what each question earned) or none.

    They are one sum in two ways, and the pass mark ties them to passed and failed: one mark beside a withheld one, or
    beside a withheld passed, can give it away, and so can the name of a question's small side. `sides`: of the exam and of
    each of its questions, the students who earned something and those who lost something, in any order. When each is 0 or 10
    and more, nobody waits for a mark and nothing of `out` is withheld, no number here is about a few."""
    return out.ungraded == 0 and all(type(n) is int for n in out) and not any(0 < n < MINIMUM for n in sides)


def total_open(total, parts):
    """Whether the whole of a column may be sent: only beside all of its parts. `parts`: as sent. What the parts leave (people
    that the column does not show) is a group of its own."""
    return all(type(part) is int for part in parts) and not 0 < total - sum(parts) < MINIMUM


def still_open(now, earlier):
    """Whether numbers that run on from month to month may be sent again: what came or went since each earlier time is 0 or
    10 and more. `now`, `earlier`: {name: number as sent}; where either is withheld there is nothing to take away."""
    return not any(0 < abs(now[name] - then[name]) < MINIMUM for then in earlier for name in now
                   if type(now[name]) is int and type(then.get(name)) is int)
