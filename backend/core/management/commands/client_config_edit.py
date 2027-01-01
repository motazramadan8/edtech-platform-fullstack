"""The app's half of the server's `client-config show|set` (scripts/server; the contract is docs/EDTECH_OPS.md).

    python manage.py client_config_edit show|set  < (the request line, a line break, then the server's client-config.json)

A payment value that the file does not name but the environment does (PAYMENT_*) is in force on the site, so it is shown
here too; taking it away writes "" into the file.
The file comes on stdin, not from the mount: after a file is replaced on the server a running container still sees the
old one. Writes nothing. The output is ASCII, one item a line, for the server script:
    BEFORE "payment":{..},"contact":{..},"sha256":".."     the file as it is (not on a refusal before it was read)
    AFTER  "payment":{..},"contact":{..},"sha256":".."     set only: the file as it would be
    FILE   <base64>                                        set only, when it would change
    RESULT ok|unchanged|refused <reason or -> <field or -> <open timed exams or ->
A value never goes to stderr or a log.
"""
import sys
from datetime import timedelta

from decouple import config
from django.core.management.base import BaseCommand
from django.db.models import Max
from django.utils import timezone

from core import client_config_edit as cce
from courses.grading import grace_seconds
from courses.models import AssessmentStart


def open_timed_exams(now=None) -> int:
    """Students inside a timed exam now: started, not handed in, time (with its grace) not over (courses.grading.deadline)."""
    now = now or timezone.now()
    starts = AssessmentStart.objects.filter(attempt__isnull=True, assessment__time_limit__gt=0)
    longest = starts.aggregate(m=Max('assessment__time_limit'))['m']
    if not longest:
        return 0
    grace = grace_seconds()
    rows = starts.filter(started_at__gte=now - timedelta(minutes=longest, seconds=grace)).values_list(
        'user_id', 'started_at', 'assessment__time_limit')
    return len({user for user, at, limit in rows.iterator() if now <= at + timedelta(minutes=limit, seconds=grace)})


class Command(BaseCommand):
    help = 'Check and prepare a change of the payment and contact details in client-config.json. Writes nothing.'

    def add_arguments(self, parser):
        parser.add_argument('action', choices=('show', 'set'))

    def handle(self, *args, **options):
        try:
            count = open_timed_exams()
        except Exception:   # information only: a database fault must not hide the answer
            count = '-'
        # The same names and defaults as CLIENT['PAYMENT'] in project/settings.py.
        env = {name: config(f'PAYMENT_{name.upper()}', default='') for name in cce.BLOCKS['payment']}
        for line in cce.answer(options['action'], self._stdin(), count, env):
            self.stdout.write(line)

    def _stdin(self):
        return sys.stdin.buffer.read()
