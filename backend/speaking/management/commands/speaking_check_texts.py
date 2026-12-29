from django.core.management.base import BaseCommand

from speaking.models import SpeakingConfig
from speaking.text import has_word


class Command(BaseCommand):
    help = 'List the speaking questions whose text has no word (the AI service refuses every recording of them). Changes nothing.'

    def handle(self, *args, **options):
        found = 0
        for config in SpeakingConfig.objects.select_related('question').order_by('question_id').iterator():
            if has_word(config.reference_text):
                continue
            found += 1
            exams = ', '.join(f'{a.pk} {a.title}' for a in config.question.assessments.order_by('pk')) or 'no exam'
            self.stdout.write(f'question {config.question_id}: in {exams}')
        self.stdout.write(f'{found} speaking question(s) without a word.')
