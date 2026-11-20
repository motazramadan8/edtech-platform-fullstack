"""
Full-complexity seed for Captain English courses.

Usage:
    python manage.py seed_courses          # add only (skip existing titles)
    python manage.py seed_courses --flush  # wipe all courses first, then seed
"""

from django.core.management.base import BaseCommand
from courses.models import (
    Course, CourseModule, Lecture, Document,
    Assessment, Question, QuestionChoice,
)
from settings_app.models import EducationSystem, EnglishLevel


# ── helpers ───────────────────────────────────────────────────────────────────

def lec(module, title, duration=None, order=1, video_url=''):
    return Lecture.objects.create(
        module=module, title=title, duration=duration,
        video_url=video_url, order=order, is_active=True,
    )


def doc(module, title, order=1):
    return Document.objects.create(
        module=module, title=title, order=order, is_active=True,
    )


def quiz(module, title, questions, time_limit=15, order=1):
    a = Assessment.objects.create(
        module=module, title=title,
        assessment_type='QUIZ', time_limit=time_limit,
        order=order, is_active=True,
    )
    _questions(a, questions)
    return a


def exam(module, title, questions, time_limit=45, order=1):
    a = Assessment.objects.create(
        module=module, title=title,
        assessment_type='EXAM', time_limit=time_limit,
        order=order, is_active=True,
    )
    _questions(a, questions)
    return a


def _questions(assessment, questions):
    for i, q in enumerate(questions, 1):
        qobj = Question.objects.create(
            assessment=assessment,
            text=q['text'],
            question_type=q['type'],
            order=i,
            max_selections=q.get('max_selections'),
        )
        for j, (text, correct) in enumerate(q.get('choices', []), 1):
            QuestionChoice.objects.create(
                question=qobj, text=text, is_correct=correct, order=j,
            )


def module(course, title, description='', order=1, parent=None):
    return CourseModule.objects.create(
        course=course, parent=parent, title=title,
        description=description, order=order, is_active=True,
    )


# ── question banks ─────────────────────────────────────────────────────────────

PRESENT_SIMPLE_Q = [
    {'text': 'She _____ to school every day. (go)', 'type': 'CHOICES', 'choices': [
        ('go', False), ('goes', True), ('going', False), ('is go', False)]},
    {'text': 'We use Present Simple for habits and routines.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'He _____ not like coffee. (do)', 'type': 'CHOICES', 'choices': [
        ('do', False), ('does', True), ('is', False), ('are', False)]},
    {'text': 'Rewrite using Present Simple: "She is a student who study hard every night."', 'type': 'REWRITE', 'choices': []},
    {'text': 'Which sentences use Present Simple correctly? (choose all)', 'type': 'MULTI_CHOICES', 'max_selections': 2, 'choices': [
        ('The sun rises in the east.', True),
        ('I am go to the gym now.', False),
        ('Water boils at 100°C.', True),
        ('They are always late.', False)]},
]

PRESENT_CONT_Q = [
    {'text': 'They _____ football right now. (play)', 'type': 'CHOICES', 'choices': [
        ('play', False), ('plays', False), ('are playing', True), ('were playing', False)]},
    {'text': 'Present Continuous can describe future arrangements.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite: "She studies at the moment." → use Present Continuous', 'type': 'REWRITE', 'choices': []},
    {'text': 'I _____ (not/watch) TV right now, I _____ (read).', 'type': 'CHOICES', 'choices': [
        ("am not watching / am reading", True),
        ("don't watch / read", False),
        ("didn't watch / read", False),
        ("am not watch / am read", False)]},
]

PRESENT_PERFECT_Q = [
    {'text': 'I _____ never _____ sushi. (eat)', 'type': 'CHOICES', 'choices': [
        ('have / eaten', True), ('has / eat', False), ('had / eaten', False), ('have / eat', False)]},
    {'text': '"Just", "already", "yet", "ever" and "never" are signals for Present Perfect.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite using Present Perfect: "She finished her homework an hour ago."', 'type': 'REWRITE', 'choices': []},
    {'text': 'They _____ in Cairo since 2015. (live)', 'type': 'CHOICES', 'choices': [
        ('live', False), ('lived', False), ('have lived', True), ('had lived', False)]},
    {'text': 'Which words are used with Present Perfect? (choose all)', 'type': 'MULTI_CHOICES', 'max_selections': 3, 'choices': [
        ('already', True), ('yesterday', False), ('just', True), ('last week', False), ('ever', True)]},
]

PAST_SIMPLE_Q = [
    {'text': 'She _____ to Paris last summer. (go)', 'type': 'CHOICES', 'choices': [
        ('goes', False), ('went', True), ('has gone', False), ('go', False)]},
    {'text': 'Past Simple is used for completed actions in the past.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite using Past Simple: "I eat breakfast at 7 am today."', 'type': 'REWRITE', 'choices': []},
    {'text': 'The irregular past of "buy" is:', 'type': 'CHOICES', 'choices': [
        ('buyed', False), ('buys', False), ('bought', True), ('buyed', False)]},
    {'text': 'Choose the irregular verbs: (choose all)', 'type': 'MULTI_CHOICES', 'max_selections': 3, 'choices': [
        ('go → went', True), ('play → played', False), ('write → wrote', True), ('walk → walked', False), ('see → saw', True)]},
]

PAST_CONT_Q = [
    {'text': 'She _____ TV when I called. (watch)', 'type': 'CHOICES', 'choices': [
        ('watched', False), ('was watching', True), ('is watching', False), ('watches', False)]},
    {'text': 'Past Continuous is used for an action that interrupted another action.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'While he _____ (study), his phone _____ (ring).', 'type': 'CHOICES', 'choices': [
        ('was studying / rang', True), ('studied / was ringing', False), ('was studying / was ring', False), ('study / rang', False)]},
    {'text': 'Rewrite: "It rained when I walked home." → use Past Continuous for the longer action.', 'type': 'REWRITE', 'choices': []},
]

PAST_PERFECT_Q = [
    {'text': 'She _____ already _____ dinner before he arrived. (cook)', 'type': 'CHOICES', 'choices': [
        ('had / cooked', True), ('has / cooked', False), ('have / cook', False), ('was / cooking', False)]},
    {'text': 'Past Perfect describes an action that happened BEFORE another past action.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite: "He left before she arrived." → use Past Perfect.', 'type': 'REWRITE', 'choices': []},
    {'text': 'By the time we reached the station, the train _____ (leave).', 'type': 'CHOICES', 'choices': [
        ('left', False), ('has left', False), ('had left', True), ('was leaving', False)]},
]

FUTURE_Q = [
    {'text': 'I think it _____ rain tomorrow.', 'type': 'CHOICES', 'choices': [
        ('is going to', False), ('will', True), ('would', False), ('going to', False)]},
    {'text': '"Going to" is used for planned decisions made before speaking.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Look at those clouds! It _____ rain. (going to)', 'type': 'CHOICES', 'choices': [
        ("will", False), ("is going to", True), ("rains", False), ("rained", False)]},
    {'text': 'Rewrite: "I decided yesterday to visit my grandma tomorrow." → use "going to"', 'type': 'REWRITE', 'choices': []},
    {'text': 'Which sentences use the future correctly? (choose all)', 'type': 'MULTI_CHOICES', 'max_selections': 2, 'choices': [
        ('I will help you.', True), ('She going to travel.', False), ('They are going to win.', True), ('He will to come.', False)]},
]

PASSIVE_SIMPLE_Q = [
    {'text': 'Change to passive: "They build the bridge."', 'type': 'CHOICES', 'choices': [
        ('The bridge builds by them.', False),
        ('The bridge is built by them.', True),
        ('The bridge was built by them.', False),
        ('The bridge built by them.', False)]},
    {'text': 'In passive voice, the object of active voice becomes the subject.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Passive voice = "to be" + _____.', 'type': 'CHOICES', 'choices': [
        ('infinitive', False), ('past participle', True), ('present participle', False), ('base form', False)]},
    {'text': 'Rewrite in passive: "The teacher corrects the papers."', 'type': 'REWRITE', 'choices': []},
    {'text': 'Which sentences are correct passive? (choose all)', 'type': 'MULTI_CHOICES', 'max_selections': 2, 'choices': [
        ('The cake was eaten by Sara.', True),
        ('The door is opens by him.', False),
        ('The letter is written by Ahmed.', True),
        ('The game plays by the team.', False)]},
]

PASSIVE_PERFECT_Q = [
    {'text': 'Change to passive: "They have repaired the car."', 'type': 'CHOICES', 'choices': [
        ('The car has been repaired.', True),
        ('The car was repaired.', False),
        ('The car is repaired.', False),
        ('The car had been repaired.', False)]},
    {'text': 'Present Perfect Passive = has/have + been + past participle.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite in Past Perfect Passive: "Someone had stolen the car."', 'type': 'REWRITE', 'choices': []},
    {'text': 'By the time the police arrived, the thief _____ (catch) already.', 'type': 'CHOICES', 'choices': [
        ('has been caught', False), ('had been caught', True), ('was caught', False), ('caught', False)]},
]

REPORTED_STATEMENTS_Q = [
    {'text': 'He said: "I am happy." → He said that he _____ happy.', 'type': 'CHOICES', 'choices': [
        ('is', False), ('was', True), ('were', False), ('be', False)]},
    {'text': 'In reported speech, "will" changes to "would".', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'She said: "I can swim." → She said that she _____ swim.', 'type': 'CHOICES', 'choices': [
        ('could', True), ('can', False), ('would', False), ('should', False)]},
    {'text': 'Rewrite: He said, "I have finished the report." → Reported speech', 'type': 'REWRITE', 'choices': []},
    {'text': 'Which backshifts are correct? (choose all)', 'type': 'MULTI_CHOICES', 'max_selections': 3, 'choices': [
        ('is → was', True), ('can → could', True), ('go → goes', False), ('will → would', True), ('play → plays', False)]},
]

REPORTED_QUESTIONS_Q = [
    {'text': 'He asked: "Where do you live?" → He asked where I _____.', 'type': 'CHOICES', 'choices': [
        ('live', False), ('lived', True), ('do live', False), ('did live', False)]},
    {'text': 'When reporting Yes/No questions, we use "if" or "whether".', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite: She asked, "Are you coming?" → Reported speech', 'type': 'REWRITE', 'choices': []},
    {'text': 'He ordered: "Sit down!" → He told me _____ down.', 'type': 'CHOICES', 'choices': [
        ('sit', False), ('to sit', True), ('sitting', False), ('that sit', False)]},
]

CONDITIONALS_Q = [
    {'text': 'If I _____ (be) you, I would study harder. (Type 2)', 'type': 'CHOICES', 'choices': [
        ('am', False), ('was', False), ('were', True), ('be', False)]},
    {'text': 'Type 1 conditional describes real/possible situations.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'If she had studied, she _____ (pass) the exam. (Type 3)', 'type': 'CHOICES', 'choices': [
        ('would pass', False), ('would have passed', True), ('had passed', False), ('would passed', False)]},
    {'text': 'Rewrite using Type 2: "I don\'t have money, so I can\'t buy it."', 'type': 'REWRITE', 'choices': []},
    {'text': 'Which conditional type uses "If + Past Simple, would + base verb"?', 'type': 'CHOICES', 'choices': [
        ('Type 0', False), ('Type 1', False), ('Type 2', True), ('Type 3', False)]},
    {'text': 'Match the correct type: (choose all Type 1 examples)', 'type': 'MULTI_CHOICES', 'max_selections': 2, 'choices': [
        ('If it rains, we will stay home.', True),
        ('If I were rich, I would travel.', False),
        ('If you heat water, it boils.', False),
        ('If she calls, I will answer.', True)]},
]

MODALS_Q = [
    {'text': '"Must" expresses:', 'type': 'CHOICES', 'choices': [
        ('ability', False), ('permission', False), ('obligation', True), ('possibility', False)]},
    {'text': '"Should" is used for advice.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'You _____ smoke in the hospital. (prohibition)', 'type': 'CHOICES', 'choices': [
        ('mustn\'t', True), ('don\'t have to', False), ('couldn\'t', False), ('shouldn\'t', False)]},
    {'text': 'Rewrite using "should": "It is advisable to drink 8 glasses of water daily."', 'type': 'REWRITE', 'choices': []},
    {'text': 'Which modals express ABILITY? (choose all)', 'type': 'MULTI_CHOICES', 'max_selections': 2, 'choices': [
        ('can', True), ('must', False), ('could', True), ('should', False), ('would', False)]},
]

READING_STRATEGIES_Q = [
    {'text': 'Skimming means reading for general overview.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Which strategy helps you find a specific phone number quickly?', 'type': 'CHOICES', 'choices': [
        ('Skimming', False), ('Scanning', True), ('Inferring', False), ('Summarizing', False)]},
    {'text': 'Rewrite as a definition: "Context clues help readers understand unknown words."', 'type': 'REWRITE', 'choices': []},
    {'text': 'The main idea is usually found in:', 'type': 'CHOICES', 'choices': [
        ('the last sentence', False), ('the middle', False), ('the topic sentence', True), ('a footnote', False)]},
    {'text': 'Select ALL correct reading strategies:', 'type': 'MULTI_CHOICES', 'max_selections': 3, 'choices': [
        ('Predict from title', True), ('Read every word equally', False),
        ('Use context clues', True), ('Ignore unknown words always', False),
        ('Identify topic sentence', True)]},
]

VOCABULARY_Q = [
    {'text': '"Enormous" means:', 'type': 'CHOICES', 'choices': [
        ('tiny', False), ('very large', True), ('beautiful', False), ('important', False)]},
    {'text': 'A synonym of "happy" is:', 'type': 'CHOICES', 'choices': [
        ('sad', False), ('angry', False), ('joyful', True), ('tired', False)]},
    {'text': 'Rewrite replacing the underlined word: "The result was "significant" → use a synonym.', 'type': 'REWRITE', 'choices': []},
    {'text': '"Reluctant" means willing and eager.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', False), ('False', True)]},
    {'text': 'Choose words that collocate with "make": (choose all)', 'type': 'MULTI_CHOICES', 'max_selections': 3, 'choices': [
        ('a decision', True), ('a mistake', True), ('a travel', False), ('progress', True), ('a journey', False)]},
]

FORMAL_EMAIL_Q = [
    {'text': 'A formal email should start with "Dear Mr./Ms. [Name]".', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Which is the correct closing for a formal email to someone you know by name?', 'type': 'CHOICES', 'choices': [
        ('Yours faithfully,', False), ('Yours sincerely,', True), ('Cheers!', False), ('See ya,', False)]},
    {'text': 'Rewrite informally: "I am writing to inquire about the position advertised."', 'type': 'REWRITE', 'choices': []},
    {'text': '"Yours faithfully" is used when you DO NOT know the recipient\'s name.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Select ALL parts of a formal email:', 'type': 'MULTI_CHOICES', 'max_selections': 4, 'choices': [
        ('Subject line', True), ('Greeting', True), ('Body paragraphs', True), ('Emojis', False), ('Closing', True)]},
]

ESSAY_WRITING_Q = [
    {'text': 'The introduction of a persuasive essay should contain:', 'type': 'CHOICES', 'choices': [
        ('the conclusion', False), ('the thesis statement', True), ('all evidence', False), ('quotations only', False)]},
    {'text': '"However" shows contrast between ideas.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Choose the correct linking word: "I love sports. _____, I am very busy." (contrast)', 'type': 'CHOICES', 'choices': [
        ('Furthermore', False), ('Therefore', False), ('However', True), ('In addition', False)]},
    {'text': 'Rewrite using a linking word: "She worked hard. She passed the exam."', 'type': 'REWRITE', 'choices': []},
    {'text': 'Select ALL addition linking words:', 'type': 'MULTI_CHOICES', 'max_selections': 3, 'choices': [
        ('Furthermore', True), ('However', False), ('Moreover', True), ('Although', False), ('In addition', True)]},
]

IELTS_READING_Q = [
    {'text': 'IELTS Reading has ___ sections.', 'type': 'CHOICES', 'choices': [
        ('2', False), ('3', True), ('4', False), ('5', False)]},
    {'text': '"True/False/Not Given" questions test if statements match the text.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite: "The paragraph implies that technology improves education." → What does "implies" mean here?', 'type': 'REWRITE', 'choices': []},
    {'text': 'In IELTS, "Not Given" means:', 'type': 'CHOICES', 'choices': [
        ('the statement is false', False), ('the information is not in the text', True),
        ('the statement is true', False), ('it contradicts the text', False)]},
]

IELTS_WRITING_Q = [
    {'text': 'Task 1 Academic requires you to describe a graph or diagram in at least ___ words.', 'type': 'CHOICES', 'choices': [
        ('100', False), ('150', True), ('200', False), ('250', False)]},
    {'text': 'Task 2 is worth more marks than Task 1.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite the informal phrase formally: "I think people should use cars less."', 'type': 'REWRITE', 'choices': []},
    {'text': 'In Task 2, you should write at least ___ words.', 'type': 'CHOICES', 'choices': [
        ('150', False), ('200', False), ('250', True), ('300', False)]},
    {'text': 'Select ALL elements of a good Task 2 essay:', 'type': 'MULTI_CHOICES', 'max_selections': 4, 'choices': [
        ('Clear thesis in introduction', True), ('Bullet points throughout', False),
        ('Body paragraphs with examples', True), ('Conclusion restating position', True),
        ('Topic sentences in each paragraph', True)]},
]

CONVERSATION_Q = [
    {'text': '"How are you?" is answered with:', 'type': 'CHOICES', 'choices': [
        ('Yes, please.', False), ('I\'m fine, thank you.', True), ('Good morning.', False), ('See you later.', False)]},
    {'text': '"Excuse me" is used to get someone\'s attention politely.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite formally: "Hey! Can ya help me?"', 'type': 'REWRITE', 'choices': []},
    {'text': 'Which phrase is used to apologize?', 'type': 'CHOICES', 'choices': [
        ('Never mind.', False), ('I\'m so sorry.', True), ('Of course!', False), ('No way!', False)]},
]

PRONUNCIATION_Q = [
    {'text': 'The word "photography" is stressed on:', 'type': 'CHOICES', 'choices': [
        ('1st syllable', False), ('2nd syllable', True), ('3rd syllable', False), ('4th syllable', False)]},
    {'text': 'Minimal pairs differ by only one sound.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Write the IPA symbol for the "th" sound in "think":', 'type': 'REWRITE', 'choices': []},
    {'text': 'Which word has a silent letter?', 'type': 'CHOICES', 'choices': [
        ('cat', False), ('knife', True), ('dog', False), ('run', False)]},
]

THANAWY_EXAM_FINAL_Q = [
    {'text': 'Change to passive: "They built the Pyramids."', 'type': 'CHOICES', 'choices': [
        ('The Pyramids are built.', False),
        ('The Pyramids were built by them.', True),
        ('The Pyramids had been built.', False),
        ('The Pyramids built by them.', False)]},
    {'text': 'He said: "I will come tomorrow." → Reported: He said he _____ come the _____ day.', 'type': 'CHOICES', 'choices': [
        ('would / next', True), ('will / next', False), ('would / following', False), ('will / following', False)]},
    {'text': 'If she _____ (study) harder, she _____ (pass) the exam. (Type 2)', 'type': 'CHOICES', 'choices': [
        ('studied / would pass', True),
        ('had studied / would have passed', False),
        ('studies / will pass', False),
        ('studied / will pass', False)]},
    {'text': '"Despite" is followed by a noun/gerund, not a clause.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', True), ('False', False)]},
    {'text': 'Rewrite: "It is necessary that you study." using "must"', 'type': 'REWRITE', 'choices': []},
    {'text': 'Rewrite in passive: "Someone has stolen my bag."', 'type': 'REWRITE', 'choices': []},
    {'text': 'Select ALL correct uses of Present Perfect:', 'type': 'MULTI_CHOICES', 'max_selections': 3, 'choices': [
        ('I have just finished.', True), ('She went there yesterday.', False),
        ('They have already left.', True), ('We are going now.', False), ('He has never tried sushi.', True)]},
    {'text': 'The conditional sentence: "If it rains, we will cancel the trip." is Type:', 'type': 'CHOICES', 'choices': [
        ('0', False), ('1', True), ('2', False), ('3', False)]},
]

ADVANCED_GRAMMAR_Q = [
    {'text': 'Choose the correct relative pronoun: "The book _____ I borrowed was excellent."', 'type': 'CHOICES', 'choices': [
        ('who', False), ('which', True), ('whom', False), ('whose', False)]},
    {'text': 'A defining relative clause can be removed without changing the core meaning.', 'type': 'TRUE_FALSE', 'choices': [
        ('True', False), ('False', True)]},
    {'text': '"Having finished the work, he went home." Rewrite without a participle clause.', 'type': 'REWRITE', 'choices': []},
    {'text': 'Inversion after "Not only": "Not only _____ he smart, but he is also kind."', 'type': 'CHOICES', 'choices': [
        ('he is', False), ('is he', True), ('was he', False), ('does he', False)]},
    {'text': 'Select ALL examples of cleft sentences:', 'type': 'MULTI_CHOICES', 'max_selections': 2, 'choices': [
        ('It was Ahmed who broke the window.', True),
        ('She is a doctor.', False),
        ('What he needs is rest.', True),
        ('They went to Cairo.', False)]},
]


class Command(BaseCommand):
    help = 'Seed database with comprehensive nested courses'

    def add_arguments(self, parser):
        parser.add_argument(
            '--flush', action='store_true',
            help='Delete all existing courses before seeding',
        )

    def handle(self, *args, **options):
        if options['flush']:
            count = Course.objects.count()
            Course.objects.all().delete()
            self.stdout.write(self.style.WARNING(f'Flushed {count} existing courses.'))

        systems = {es.name_ar: es for es in EducationSystem.objects.all()}
        levels = {el.name_en: el for el in EnglishLevel.objects.all()}

        self._course_1_grammar(systems, levels)
        self._course_2_skills(systems, levels)
        self._course_3_thanawy_prep(systems, levels)
        self._course_4_everyone(systems, levels)
        self._course_5_ielts(systems, levels)
        self._course_6_advanced(systems, levels)

        self.stdout.write(self.style.SUCCESS('\n✓ Full seed complete.'))
        self._print_summary()

    # ── Course 1 ──────────────────────────────────────────────────────────────

    def _course_1_grammar(self, systems, levels):
        title = 'قواعد اللغة الإنجليزية الكاملة – من الصفر للاحتراف'
        if Course.objects.filter(title=title).exists():
            self.stdout.write(f'  skip: {title}')
            return

        c = Course.objects.create(
            title=title,
            description='كورس شامل يغطي كل قواعد اللغة الإنجليزية المطلوبة لامتحان الثانوية العامة مع تدريبات على جميع أنواع الأسئلة.',
            is_for_all_systems=False,
            english_level=levels.get('Beginner'),
            is_active=True, order=1,
        )
        c.education_systems.set([systems['ثانوي عام'], systems['أزهري']])
        self.stdout.write(self.style.SUCCESS(f'\n[1] {c.title}'))

        # ── Module 1: Tenses (3 levels deep) ──
        m_tenses = module(c, 'الأزمنة (Tenses)', 'شرح شامل لجميع أزمنة اللغة الإنجليزية', order=1)

        # Sub-module: Present Tenses
        m_present = module(c, 'Present Tenses – أزمنة المضارع', order=1, parent=m_tenses)

        m_ps = module(c, 'Present Simple', 'الاستخدام والتكوين مع التدريبات', order=1, parent=m_present)
        lec(m_ps, 'Present Simple – الاستخدامات الخمس', 18, 1)
        lec(m_ps, 'التكوين: الإيجاب والنفي والسؤال', 15, 2)
        lec(m_ps, 'أمثلة من امتحانات الثانوية', 12, 3)
        doc(m_ps, 'ملزمة Present Simple كاملة PDF', 1)
        quiz(m_ps, 'اختبار Present Simple', PRESENT_SIMPLE_Q, time_limit=20)

        m_pc = module(c, 'Present Continuous', 'المضارع المستمر واستخداماته', order=2, parent=m_present)
        lec(m_pc, 'Present Continuous – متى نستخدمه؟', 14, 1)
        lec(m_pc, 'Present Continuous للمستقبل المرتب', 12, 2)
        doc(m_pc, 'ملخص Present Continuous PDF', 1)
        quiz(m_pc, 'اختبار Present Continuous', PRESENT_CONT_Q, time_limit=15)

        m_pperf = module(c, 'Present Perfect', 'المضارع التام وإشاراته الزمنية', order=3, parent=m_present)
        lec(m_pperf, 'Present Perfect – التكوين والإشارات', 20, 1)
        lec(m_pperf, 'Present Perfect vs Past Simple – الفرق', 18, 2)
        lec(m_pperf, 'Present Perfect Continuous', 15, 3)
        doc(m_pperf, 'جدول مقارنة Present Perfect vs Past Simple', 1)
        doc(m_pperf, 'تدريبات Present Perfect المكثفة PDF', 2)
        quiz(m_pperf, 'اختبار Present Perfect', PRESENT_PERFECT_Q, time_limit=20)

        # Sub-module: Past Tenses
        m_past = module(c, 'Past Tenses – أزمنة الماضي', order=2, parent=m_tenses)

        m_past_s = module(c, 'Past Simple', 'الماضي البسيط والأفعال الشاذة', order=1, parent=m_past)
        lec(m_past_s, 'Past Simple – التكوين والأفعال الشاذة', 22, 1)
        lec(m_past_s, 'قائمة الأفعال الشاذة الأكثر شيوعاً', 20, 2)
        doc(m_past_s, 'قائمة 150 فعل شاذ PDF', 1)
        quiz(m_past_s, 'اختبار Past Simple', PAST_SIMPLE_Q, time_limit=20)

        m_past_c = module(c, 'Past Continuous', 'الماضي المستمر مع while/when', order=2, parent=m_past)
        lec(m_past_c, 'Past Continuous – التكوين والاستخدام', 16, 1)
        lec(m_past_c, 'while, when, as مع Past Tenses', 18, 2)
        doc(m_past_c, 'تدريبات Past Continuous PDF', 1)
        quiz(m_past_c, 'اختبار Past Continuous', PAST_CONT_Q, time_limit=15)

        m_past_p = module(c, 'Past Perfect', 'الماضي التام – before/after/by the time', order=3, parent=m_past)
        lec(m_past_p, 'Past Perfect – التكوين والاستخدام', 18, 1)
        lec(m_past_p, 'Past Perfect vs Past Simple – الفرق', 14, 2)
        doc(m_past_p, 'تدريبات Past Perfect PDF', 1)
        quiz(m_past_p, 'اختبار Past Perfect', PAST_PERFECT_Q, time_limit=15)

        # Sub-module: Future
        m_future = module(c, 'Future Tenses – أزمنة المستقبل', order=3, parent=m_tenses)

        m_will_going = module(c, 'Will & Going to', 'الفرق بين will و going to', order=1, parent=m_future)
        lec(m_will_going, 'Will – الاستخدامات والتكوين', 15, 1)
        lec(m_will_going, 'Going to – القرارات المخططة', 14, 2)
        lec(m_will_going, 'الفرق بين will و going to مع أمثلة', 16, 3)
        doc(m_will_going, 'جدول مقارنة Will vs Going to PDF', 1)
        quiz(m_will_going, 'اختبار Future Tenses', FUTURE_Q, time_limit=20)

        m_fut_cont = module(c, 'Future Continuous & Perfect', order=2, parent=m_future)
        lec(m_fut_cont, 'Future Continuous – سأكون فاعلاً', 14, 1)
        lec(m_fut_cont, 'Future Perfect – سأكون قد أنهيت', 13, 2)
        doc(m_fut_cont, 'ملخص Future Tenses PDF', 1)
        quiz(m_fut_cont, 'اختبار Future Continuous & Perfect', [
            {'text': 'This time tomorrow, I _____ (fly) to London.', 'type': 'CHOICES', 'choices': [
                ('will fly', False), ('will be flying', True), ('am flying', False), ('flew', False)]},
            {'text': 'By next year, she _____ (finish) her degree.', 'type': 'CHOICES', 'choices': [
                ('will finish', False), ('will have finished', True), ('is finishing', False), ('finishes', False)]},
            {'text': 'Future Perfect describes an action completed before a future point.', 'type': 'TRUE_FALSE', 'choices': [
                ('True', True), ('False', False)]},
        ], time_limit=12)

        # ── Module 2: Passive Voice ──
        m_passive = module(c, 'الصوت المجهول (Passive Voice)', 'تحويل الجمل من المعلوم للمجهول في جميع الأزمنة', order=2)

        m_pass_simple = module(c, 'Passive in Simple Tenses', order=1, parent=m_passive)
        lec(m_pass_simple, 'Passive Voice – القاعدة الأساسية', 18, 1)
        lec(m_pass_simple, 'Passive في Present & Past Simple', 20, 2)
        lec(m_pass_simple, 'Passive في Future Simple', 12, 3)
        doc(m_pass_simple, 'جدول Passive في جميع الأزمنة PDF', 1)
        quiz(m_pass_simple, 'اختبار Passive Simple Tenses', PASSIVE_SIMPLE_Q, time_limit=20)

        m_pass_perfect = module(c, 'Passive in Perfect Tenses', order=2, parent=m_passive)
        lec(m_pass_perfect, 'Present Perfect Passive', 16, 1)
        lec(m_pass_perfect, 'Past Perfect Passive', 14, 2)
        doc(m_pass_perfect, 'تدريبات Passive Perfect PDF', 1)
        quiz(m_pass_perfect, 'اختبار Passive Perfect Tenses', PASSIVE_PERFECT_Q, time_limit=18)

        m_pass_modal = module(c, 'Passive with Modals & Infinitives', order=3, parent=m_passive)
        lec(m_pass_modal, 'Modal + be + Past Participle', 15, 1)
        lec(m_pass_modal, 'Passive Infinitive & Gerund', 13, 2)
        doc(m_pass_modal, 'Passive Modals – أمثلة وتدريبات PDF', 1)
        quiz(m_pass_modal, 'اختبار Passive Modals', [
            {'text': 'The work must _____ finished by Monday.', 'type': 'CHOICES', 'choices': [
                ('be', True), ('is', False), ('been', False), ('being', False)]},
            {'text': 'She avoided _____ photographed. (passive gerund)', 'type': 'CHOICES', 'choices': [
                ('being', True), ('be', False), ('been', False), ('to be', False)]},
            {'text': 'Passive infinitive: "I want to be promoted."', 'type': 'TRUE_FALSE', 'choices': [
                ('True', True), ('False', False)]},
        ], time_limit=12)

        # ── Module 3: Reported Speech ──
        m_reported = module(c, 'الكلام المنقول (Reported Speech)', order=3)

        m_rep_stmts = module(c, 'Reporting Statements', 'تحويل الجمل الخبرية', order=1, parent=m_reported)
        lec(m_rep_stmts, 'Reported Statements – القاعدة والتحويل', 22, 1)
        lec(m_rep_stmts, 'تحويل الضمائر وظروف الزمان والمكان', 18, 2)
        doc(m_rep_stmts, 'جدول تحويل Backshift PDF', 1)
        quiz(m_rep_stmts, 'اختبار Reported Statements', REPORTED_STATEMENTS_Q, time_limit=20)

        m_rep_qstn = module(c, 'Reporting Questions & Commands', order=2, parent=m_reported)
        lec(m_rep_qstn, 'Reported Questions – if/whether', 18, 1)
        lec(m_rep_qstn, 'Reported Commands & Requests', 15, 2)
        doc(m_rep_qstn, 'تدريبات Reported Questions & Commands PDF', 1)
        quiz(m_rep_qstn, 'اختبار Reported Questions', REPORTED_QUESTIONS_Q, time_limit=18)

        # ── Module 4: Conditionals & Modals ──
        m_cond = module(c, 'Conditionals & Modal Verbs', order=4)

        m_cond_types = module(c, 'Conditional Sentences (Types 0–3)', order=1, parent=m_cond)
        lec(m_cond_types, 'Type 0 & 1 – الحقائق والمحتمل', 20, 1)
        lec(m_cond_types, 'Type 2 – الفرضي الحاضر', 18, 2)
        lec(m_cond_types, 'Type 3 – الفرضي الماضي', 18, 3)
        lec(m_cond_types, 'Mixed Conditionals – خلط الأنواع', 15, 4)
        doc(m_cond_types, 'جدول شامل للـ Conditionals PDF', 1)
        doc(m_cond_types, 'تدريبات مكثفة على Conditionals PDF', 2)
        quiz(m_cond_types, 'اختبار Conditionals', CONDITIONALS_Q, time_limit=25)

        m_modals = module(c, 'Modal Verbs – الأفعال الناقصة', order=2, parent=m_cond)
        lec(m_modals, 'Can, Could, May, Might', 18, 1)
        lec(m_modals, 'Must, Have to, Need to', 16, 2)
        lec(m_modals, 'Should, Ought to, Had better', 14, 3)
        lec(m_modals, 'Will, Would – الاستخدامات المختلفة', 15, 4)
        doc(m_modals, 'جدول Modal Verbs كامل PDF', 1)
        quiz(m_modals, 'اختبار Modal Verbs', MODALS_Q, time_limit=20)

        # ── Module 5: Final Exam ──
        m_final = module(c, 'الامتحان النهائي الشامل', 'امتحان يغطي جميع موضوعات الكورس', order=5)
        lec(m_final, 'مراجعة سريعة – كل القواعد في 45 دقيقة', 45, 1)
        doc(m_final, 'ورقة مراجعة شاملة للقواعد PDF', 1)
        exam(m_final, 'امتحان نهائي شامل – Grammar', THANAWY_EXAM_FINAL_Q, time_limit=60)

        self.stdout.write(f'   Modules: {CourseModule.objects.filter(course=c).count()} | Lectures: {Lecture.objects.filter(module__course=c).count()}')

    # ── Course 2 ──────────────────────────────────────────────────────────────

    def _course_2_skills(self, systems, levels):
        title = 'مهارات اللغة الإنجليزية – قراءة وكتابة ومفردات'
        if Course.objects.filter(title=title).exists():
            self.stdout.write(f'  skip: {title}')
            return

        c = Course.objects.create(
            title=title,
            description='تطوير مهارات القراءة والكتابة والمفردات بأسلوب منهجي لامتحانات الثانوية.',
            is_for_all_systems=False,
            english_level=levels.get('Intermediate'),
            is_active=True, order=2,
        )
        c.education_systems.set([systems['ثانوي عام']])
        self.stdout.write(self.style.SUCCESS(f'\n[2] {c.title}'))

        # Reading
        m_read = module(c, 'Reading Skills – مهارات القراءة', order=1)

        m_strat = module(c, 'استراتيجيات القراءة', order=1, parent=m_read)
        lec(m_strat, 'Skimming vs Scanning', 16, 1)
        lec(m_strat, 'Inferring & Predicting Meaning', 14, 2)
        lec(m_strat, 'Identifying Main Idea & Supporting Details', 18, 3)
        doc(m_strat, 'نصوص تدريبية – استراتيجيات القراءة PDF', 1)
        quiz(m_strat, 'اختبار استراتيجيات القراءة', READING_STRATEGIES_Q, time_limit=20)

        m_comprehension = module(c, 'Reading Comprehension Practice', order=2, parent=m_read)
        lec(m_comprehension, 'نص 1: Technology in Education – حل مفصل', 25, 1)
        lec(m_comprehension, 'نص 2: Environment & Climate – حل مفصل', 22, 2)
        lec(m_comprehension, 'نص 3: Health & Medicine – حل مفصل', 20, 3)
        doc(m_comprehension, 'مجموعة نصوص قراءة مع الإجابات PDF', 1)
        exam(m_comprehension, 'امتحان Reading Comprehension', [
            {'text': 'What is the main purpose of the first paragraph in a text?', 'type': 'CHOICES', 'choices': [
                ('Provide evidence', False), ('Introduce the topic', True), ('Summarize the text', False), ('Give examples', False)]},
            {'text': 'Context clues can help you understand unfamiliar words.', 'type': 'TRUE_FALSE', 'choices': [
                ('True', True), ('False', False)]},
            {'text': 'Rewrite: Summarize this idea in one sentence: "Technology has changed the way we communicate, work and learn in the 21st century."', 'type': 'REWRITE', 'choices': []},
        ], time_limit=30)

        # Vocabulary
        m_vocab = module(c, 'Vocabulary & Collocations', order=2)

        m_vocab_main = module(c, 'أساسيات المفردات', order=1, parent=m_vocab)
        lec(m_vocab_main, 'Context Clues – استنتاج المعنى', 17, 1)
        lec(m_vocab_main, 'Word Formation – تكوين الكلمات', 20, 2)
        lec(m_vocab_main, 'Synonyms & Antonyms', 15, 3)
        doc(m_vocab_main, 'أكثر 500 كلمة شيوعاً في الثانوية PDF', 1)
        quiz(m_vocab_main, 'اختبار المفردات الأساسية', VOCABULARY_Q, time_limit=15)

        m_collocations = module(c, 'Collocations & Phrasal Verbs', order=2, parent=m_vocab)
        lec(m_collocations, 'Strong Collocations – make/do/have/take', 22, 1)
        lec(m_collocations, 'Phrasal Verbs الأكثر شيوعاً (100 فعل)', 30, 2)
        doc(m_collocations, 'قائمة Collocations مصنفة PDF', 1)
        doc(m_collocations, 'قائمة Phrasal Verbs مع الأمثلة PDF', 2)
        quiz(m_collocations, 'اختبار Collocations', [
            {'text': 'She _____ a decision to study abroad.', 'type': 'CHOICES', 'choices': [
                ('did', False), ('made', True), ('took', False), ('had', False)]},
            {'text': '"Look up" means to search for information.', 'type': 'TRUE_FALSE', 'choices': [
                ('True', True), ('False', False)]},
            {'text': 'Choose correct collocations with "do": (choose all)', 'type': 'MULTI_CHOICES', 'max_selections': 3, 'choices': [
                ('do homework', True), ('do a mistake', False), ('do exercise', True), ('do a decision', False), ('do research', True)]},
        ], time_limit=15)

        # Writing
        m_write = module(c, 'Writing Skills – مهارات الكتابة', order=3)

        m_email = module(c, 'Email Writing – كتابة الإيميل', order=1, parent=m_write)

        m_formal_email = module(c, 'Formal Email – الإيميل الرسمي', order=1, parent=m_email)
        lec(m_formal_email, 'مكونات الإيميل الرسمي', 20, 1)
        lec(m_formal_email, 'نماذج إيميلات رسمية بالتصحيح', 18, 2)
        doc(m_formal_email, 'نماذج إيميلات رسمية جاهزة PDF', 1)
        quiz(m_formal_email, 'اختبار الإيميل الرسمي', FORMAL_EMAIL_Q, time_limit=20)

        m_informal_email = module(c, 'Informal Email – الإيميل غير الرسمي', order=2, parent=m_email)
        lec(m_informal_email, 'مكونات الإيميل غير الرسمي', 15, 1)
        lec(m_informal_email, 'الفرق بين الإيميل الرسمي وغير الرسمي', 14, 2)
        doc(m_informal_email, 'نماذج إيميلات غير رسمية PDF', 1)
        quiz(m_informal_email, 'اختبار الإيميل غير الرسمي', [
            {'text': '"Hi Sarah!" is an appropriate informal email opening.', 'type': 'TRUE_FALSE', 'choices': [
                ('True', True), ('False', False)]},
            {'text': 'Informal emails use contractions like "I\'m" and "don\'t".', 'type': 'TRUE_FALSE', 'choices': [
                ('True', True), ('False', False)]},
        ], time_limit=10)

        m_essay = module(c, 'Essay Writing – كتابة المقال', order=2, parent=m_write)

        m_persuasive = module(c, 'Persuasive Essay – المقال الإقناعي', order=1, parent=m_essay)
        lec(m_persuasive, 'بنية المقال الإقناعي', 22, 1)
        lec(m_persuasive, 'أدوات الربط والتنظيم', 18, 2)
        lec(m_persuasive, 'نموذج مقال إقناعي بالتصحيح', 20, 3)
        doc(m_persuasive, 'نماذج مقالات إقناعية بالتقييم PDF', 1)
        doc(m_persuasive, 'قائمة أدوات الربط المصنفة PDF', 2)
        exam(m_persuasive, 'امتحان المقال الإقناعي', ESSAY_WRITING_Q, time_limit=40)

        m_descriptive = module(c, 'Descriptive Essay – المقال الوصفي', order=2, parent=m_essay)
        lec(m_descriptive, 'بنية المقال الوصفي', 18, 1)
        lec(m_descriptive, 'الصفات والتعابير الوصفية', 16, 2)
        doc(m_descriptive, 'نماذج مقالات وصفية PDF', 1)
        quiz(m_descriptive, 'اختبار المقال الوصفي', [
            {'text': 'A descriptive essay creates a vivid picture using sensory details.', 'type': 'TRUE_FALSE', 'choices': [
                ('True', True), ('False', False)]},
            {'text': 'The most specific detail goes in:', 'type': 'CHOICES', 'choices': [
                ('introduction', False), ('body paragraphs', True), ('conclusion', False), ('title', False)]},
        ], time_limit=10)

        self.stdout.write(f'   Modules: {CourseModule.objects.filter(course=c).count()} | Lectures: {Lecture.objects.filter(module__course=c).count()}')

    # ── Course 3 ──────────────────────────────────────────────────────────────

    def _course_3_thanawy_prep(self, systems, levels):
        title = 'المراجعة النهائية للثانوية العامة – الكورس الشامل'
        if Course.objects.filter(title=title).exists():
            self.stdout.write(f'  skip: {title}')
            return

        c = Course.objects.create(
            title=title,
            description='مراجعة نهائية شاملة لجميع مهارات اللغة الإنجليزية: قواعد، قراءة، كتابة، مفردات، مع نماذج امتحانات سابقة.',
            is_for_all_systems=False,
            english_level=levels.get('Intermediate'),
            is_active=True, order=3,
        )
        c.education_systems.set([systems['ثانوي عام'], systems['أزهري']])
        self.stdout.write(self.style.SUCCESS(f'\n[3] {c.title}'))

        # Grammar review
        m_gram = module(c, 'مراجعة Grammar', order=1)

        m_gram_tenses = module(c, 'مراجعة الأزمنة', order=1, parent=m_gram)
        lec(m_gram_tenses, 'جميع الأزمنة في 60 دقيقة', 60, 1)
        lec(m_gram_tenses, 'نقاط الضعف الأكثر شيوعاً في الأزمنة', 25, 2)
        doc(m_gram_tenses, 'جدول مراجعة الأزمنة الكامل PDF', 1)
        exam(m_gram_tenses, 'امتحان مراجعة الأزمنة', PAST_SIMPLE_Q + FUTURE_Q[:3], time_limit=35)

        m_gram_struct = module(c, 'مراجعة التراكيب', order=2, parent=m_gram)
        lec(m_gram_struct, 'مراجعة Passive Voice سريعة', 20, 1)
        lec(m_gram_struct, 'مراجعة Reported Speech سريعة', 18, 2)
        lec(m_gram_struct, 'مراجعة Conditionals سريعة', 18, 3)
        doc(m_gram_struct, 'ملخص التراكيب الكامل PDF', 1)
        exam(m_gram_struct, 'امتحان مراجعة التراكيب', THANAWY_EXAM_FINAL_Q[:5], time_limit=30)

        # Past papers
        m_papers = module(c, 'نماذج امتحانات سابقة', order=2)

        m_2022 = module(c, 'نموذج امتحان 2022', order=1, parent=m_papers)
        lec(m_2022, 'حل نموذج 2022 – الجزء الأول (Grammar)', 40, 1)
        lec(m_2022, 'حل نموذج 2022 – الجزء الثاني (Reading)', 35, 2)
        lec(m_2022, 'حل نموذج 2022 – الجزء الثالث (Writing)', 30, 3)
        doc(m_2022, 'نموذج امتحان 2022 PDF', 1)
        doc(m_2022, 'إجابة نموذج 2022 PDF', 2)
        exam(m_2022, 'اختبار تجريبي على نموذج 2022', THANAWY_EXAM_FINAL_Q[:4], time_limit=45)

        m_2023 = module(c, 'نموذج امتحان 2023', order=2, parent=m_papers)
        lec(m_2023, 'حل نموذج 2023 – الجزء الأول', 42, 1)
        lec(m_2023, 'حل نموذج 2023 – الجزء الثاني', 38, 2)
        doc(m_2023, 'نموذج امتحان 2023 PDF', 1)
        doc(m_2023, 'إجابة نموذج 2023 PDF', 2)

        m_2024 = module(c, 'نموذج امتحان 2024', order=3, parent=m_papers)
        lec(m_2024, 'حل نموذج 2024 كاملاً بالشرح التفصيلي', 70, 1)
        doc(m_2024, 'نموذج امتحان 2024 PDF', 1)
        doc(m_2024, 'إجابة نموذج 2024 PDF', 2)
        exam(m_2024, 'الامتحان التجريبي النهائي', THANAWY_EXAM_FINAL_Q, time_limit=60)

        # Tips & tricks
        m_tips = module(c, 'استراتيجيات حل الامتحان', order=3)
        lec(m_tips, 'كيف توزع وقتك في الامتحان', 20, 1)
        lec(m_tips, 'أكثر 20 خطأ شائع في الامتحان', 25, 2)
        lec(m_tips, 'نصائح قبل الامتحان بـ 24 ساعة', 15, 3)
        doc(m_tips, 'قائمة المراجعة النهائية قبل الامتحان PDF', 1)

        self.stdout.write(f'   Modules: {CourseModule.objects.filter(course=c).count()} | Lectures: {Lecture.objects.filter(module__course=c).count()}')

    # ── Course 4 ──────────────────────────────────────────────────────────────

    def _course_4_everyone(self, systems, levels):
        title = 'English for Everyone – الإنجليزية للجميع'
        if Course.objects.filter(title=title).exists():
            self.stdout.write(f'  skip: {title}')
            return

        c = Course.objects.create(
            title=title,
            description='كورس مبتدئ متاح لجميع الطلاب بغض النظر عن نظامهم الدراسي. أساسيات المحادثة والنطق.',
            is_for_all_systems=True,
            english_level=levels.get('Beginner'),
            is_active=True, order=4,
        )
        self.stdout.write(self.style.SUCCESS(f'\n[4] {c.title}'))

        m_intro = module(c, 'التحيات والتعارف', order=1)

        m_greet = module(c, 'Greetings – كيف تقول مرحبا', order=1, parent=m_intro)
        lec(m_greet, 'التحيات الرسمية وغير الرسمية', 12, 1)
        lec(m_greet, 'كيف تسأل عن حال شخص', 10, 2)
        doc(m_greet, 'عبارات التحية الشائعة PDF', 1)
        quiz(m_greet, 'اختبار التحيات', CONVERSATION_Q[:2], time_limit=8)

        m_intro_self = module(c, 'Introducing Yourself', order=2, parent=m_intro)
        lec(m_intro_self, 'تعريف نفسك بالإنجليزية', 14, 1)
        lec(m_intro_self, 'الأسئلة الشخصية الشائعة', 12, 2)
        doc(m_intro_self, 'نموذج تعريف بالنفس PDF', 1)
        quiz(m_intro_self, 'اختبار التعريف بالنفس', CONVERSATION_Q[2:], time_limit=8)

        m_numbers = module(c, 'الأرقام والألوان والوقت', order=2)

        m_nums = module(c, 'Numbers & Dates', order=1, parent=m_numbers)
        lec(m_nums, 'الأرقام 1–1000 بالنطق الصحيح', 15, 1)
        lec(m_nums, 'التواريخ والأيام والأشهر', 14, 2)
        doc(m_nums, 'جدول الأرقام والتواريخ PDF', 1)
        quiz(m_nums, 'اختبار الأرقام', [
            {'text': 'How do you say 15?', 'type': 'CHOICES', 'choices': [
                ('Fifty', False), ('Fifteen', True), ('Five', False), ('Fourteen', False)]},
            {'text': 'How do you say the date: 1/1/2024?', 'type': 'CHOICES', 'choices': [
                ('One one twenty twenty-four', False), ('The first of January, twenty twenty-four', True),
                ('January one twenty twenty-four', False), ('First January two thousand twenty-four', False)]},
        ], time_limit=8)

        m_colors = module(c, 'Colors & Adjectives', order=2, parent=m_numbers)
        lec(m_colors, 'الألوان الأساسية والثانوية', 10, 1)
        lec(m_colors, 'أكثر 50 صفة شيوعاً', 14, 2)
        doc(m_colors, 'قاموس الألوان والصفات PDF', 1)
        quiz(m_colors, 'اختبار الألوان والصفات', [
            {'text': 'What color is the sky?', 'type': 'CHOICES', 'choices': [
                ('Red', False), ('Blue', True), ('Green', False), ('Yellow', False)]},
            {'text': 'The opposite of "happy" is:', 'type': 'CHOICES', 'choices': [
                ('joyful', False), ('sad', True), ('excited', False), ('calm', False)]},
        ], time_limit=8)

        m_pronunciation = module(c, 'Pronunciation & Phonics', order=3)

        m_sounds = module(c, 'English Sounds & Phonemes', order=1, parent=m_pronunciation)
        lec(m_sounds, 'الأصوات الإنجليزية – Vowels & Consonants', 20, 1)
        lec(m_sounds, 'Minimal Pairs – الأصوات المتشابهة', 18, 2)
        lec(m_sounds, 'Silent Letters – الحروف الصامتة', 14, 3)
        doc(m_sounds, 'جدول الفونيم الإنجليزي PDF', 1)
        quiz(m_sounds, 'اختبار الأصوات والنطق', PRONUNCIATION_Q, time_limit=15)

        m_stress = module(c, 'Word Stress & Intonation', order=2, parent=m_pronunciation)
        lec(m_stress, 'Word Stress – أين يقع الضغط', 16, 1)
        lec(m_stress, 'Sentence Intonation – التنغيم', 14, 2)
        doc(m_stress, 'قواعد الضغط الكلمي PDF', 1)

        self.stdout.write(f'   Modules: {CourseModule.objects.filter(course=c).count()} | Lectures: {Lecture.objects.filter(module__course=c).count()}')

    # ── Course 5 ──────────────────────────────────────────────────────────────

    def _course_5_ielts(self, systems, levels):
        title = 'IELTS Preparation – التحضير لاختبار IELTS'
        if Course.objects.filter(title=title).exists():
            self.stdout.write(f'  skip: {title}')
            return

        c = Course.objects.create(
            title=title,
            description='كورس متخصص للتحضير لاختبار IELTS Academic بهدف الحصول على Band 7+. يغطي الأقسام الأربعة.',
            is_for_all_systems=False,
            english_level=levels.get('Upper Intermediate'),
            is_active=True, order=5,
        )
        c.education_systems.set([systems['بكالوريا']])
        self.stdout.write(self.style.SUCCESS(f'\n[5] {c.title}'))

        # Reading
        m_read = module(c, 'IELTS Reading', order=1)

        m_read_intro = module(c, 'Reading Overview & Question Types', order=1, parent=m_read)
        lec(m_read_intro, 'مقدمة IELTS Reading – البنية والأقسام', 20, 1)
        lec(m_read_intro, 'True / False / Not Given Strategy', 22, 2)
        lec(m_read_intro, 'Matching Headings Strategy', 20, 3)
        lec(m_read_intro, 'Summary & Sentence Completion', 18, 4)
        doc(m_read_intro, 'IELTS Reading Question Types Guide PDF', 1)
        quiz(m_read_intro, 'اختبار IELTS Reading Strategies', IELTS_READING_Q, time_limit=20)

        m_read_practice = module(c, 'Reading Practice Tests', order=2, parent=m_read)

        m_rp1 = module(c, 'Practice Test 1 – Technology', order=1, parent=m_read_practice)
        lec(m_rp1, 'Technology Text – Guided Solution', 35, 1)
        doc(m_rp1, 'Technology Reading Passage + Answers PDF', 1)
        exam(m_rp1, 'Reading Test 1 – Technology', IELTS_READING_Q, time_limit=60)

        m_rp2 = module(c, 'Practice Test 2 – Environment', order=2, parent=m_read_practice)
        lec(m_rp2, 'Environment Text – Guided Solution', 38, 1)
        doc(m_rp2, 'Environment Reading Passage + Answers PDF', 1)
        exam(m_rp2, 'Reading Test 2 – Environment', IELTS_READING_Q, time_limit=60)

        # Writing
        m_write = module(c, 'IELTS Writing', order=2)

        m_task1 = module(c, 'Task 1 – Academic Writing', order=1, parent=m_write)

        m_graphs = module(c, 'Graphs & Charts', order=1, parent=m_task1)
        lec(m_graphs, 'Line Graph – وصف الاتجاهات', 25, 1)
        lec(m_graphs, 'Bar Chart – المقارنة', 22, 2)
        lec(m_graphs, 'Pie Chart – النسب', 18, 3)
        doc(m_graphs, 'Graph Vocabulary & Phrases PDF', 1)
        quiz(m_graphs, 'اختبار Task 1 Graphs', IELTS_WRITING_Q[:3], time_limit=20)

        m_diagrams = module(c, 'Diagrams & Maps', order=2, parent=m_task1)
        lec(m_diagrams, 'Process Diagram – وصف العمليات', 22, 1)
        lec(m_diagrams, 'Map – وصف التغيرات المكانية', 20, 2)
        doc(m_diagrams, 'Diagram & Map Sample Answers PDF', 1)

        m_task2 = module(c, 'Task 2 – Essay Writing', order=2, parent=m_write)

        m_opinion = module(c, 'Opinion & Discussion Essays', order=1, parent=m_task2)
        lec(m_opinion, 'Opinion Essay Structure', 25, 1)
        lec(m_opinion, 'Discussion Essay – Both Sides', 22, 2)
        lec(m_opinion, 'Sample Band 8 Essay – Analysis', 30, 3)
        doc(m_opinion, 'Task 2 Essay Templates PDF', 1)
        exam(m_opinion, 'امتحان Task 2 Essay', IELTS_WRITING_Q, time_limit=60)

        m_problem = module(c, 'Problem & Solution Essays', order=2, parent=m_task2)
        lec(m_problem, 'Problem/Solution Essay Structure', 20, 1)
        lec(m_problem, 'Cause & Effect Essays', 18, 2)
        doc(m_problem, 'Problem-Solution Sample Essays PDF', 1)

        # Listening
        m_listen = module(c, 'IELTS Listening', order=3)
        lec(m_listen, 'Listening Section 1 – Conversation Strategy', 22, 1)
        lec(m_listen, 'Listening Section 2 – Monologue Strategy', 20, 2)
        lec(m_listen, 'Listening Sections 3 & 4 – Academic', 25, 3)
        doc(m_listen, 'IELTS Listening Practice Scripts PDF', 1)

        # Speaking
        m_speak = module(c, 'IELTS Speaking', order=4)

        m_sp1 = module(c, 'Speaking Part 1 – Introduction', order=1, parent=m_speak)
        lec(m_sp1, 'Part 1 – Common Topics & Model Answers', 20, 1)
        lec(m_sp1, 'How to Extend Your Answers', 16, 2)
        doc(m_sp1, 'Part 1 Question Bank PDF', 1)

        m_sp2 = module(c, 'Speaking Part 2 – Long Turn', order=2, parent=m_speak)
        lec(m_sp2, 'Part 2 – Cue Card Strategy', 22, 1)
        lec(m_sp2, 'Sample Part 2 Responses – Band 7', 25, 2)
        doc(m_sp2, 'Part 2 Cue Cards Practice PDF', 1)

        m_sp3 = module(c, 'Speaking Part 3 – Discussion', order=3, parent=m_speak)
        lec(m_sp3, 'Part 3 – Abstract Questions Strategy', 20, 1)
        lec(m_sp3, 'Discourse Markers for Speaking', 15, 2)

        self.stdout.write(f'   Modules: {CourseModule.objects.filter(course=c).count()} | Lectures: {Lecture.objects.filter(module__course=c).count()}')

    # ── Course 6 ──────────────────────────────────────────────────────────────

    def _course_6_advanced(self, systems, levels):
        title = 'Advanced English – لغة إنجليزية متقدمة'
        if Course.objects.filter(title=title).exists():
            self.stdout.write(f'  skip: {title}')
            return

        c = Course.objects.create(
            title=title,
            description='كورس متقدم يغطي تراكيب اللغة الإنجليزية الصعبة كـ Inversion وCleft Sentences والـ Participle Clauses.',
            is_for_all_systems=False,
            english_level=levels.get('Advanced'),
            is_active=True, order=6,
        )
        c.education_systems.set([systems['بكالوريا']])
        self.stdout.write(self.style.SUCCESS(f'\n[6] {c.title}'))

        m_complex = module(c, 'Complex Grammar Structures', order=1)

        m_relative = module(c, 'Relative Clauses – جمل الوصل', order=1, parent=m_complex)
        lec(m_relative, 'Defining vs Non-defining Relative Clauses', 25, 1)
        lec(m_relative, 'Relative Pronouns – who, which, that, whose, whom', 20, 2)
        lec(m_relative, 'Reduced Relative Clauses', 18, 3)
        doc(m_relative, 'Relative Clauses Practice PDF', 1)
        quiz(m_relative, 'اختبار Relative Clauses', ADVANCED_GRAMMAR_Q[:3], time_limit=20)

        m_participle = module(c, 'Participle Clauses', order=2, parent=m_complex)
        lec(m_participle, 'Present Participle Clauses', 20, 1)
        lec(m_participle, 'Past Participle Clauses', 18, 2)
        lec(m_participle, 'Perfect Participle Clauses – Having done...', 16, 3)
        doc(m_participle, 'Participle Clauses Examples & Exercises PDF', 1)
        quiz(m_participle, 'اختبار Participle Clauses', ADVANCED_GRAMMAR_Q[2:4], time_limit=15)

        m_inversion = module(c, 'Inversion & Emphasis', order=3, parent=m_complex)
        lec(m_inversion, 'Negative Inversion – Not only / Hardly / Never', 22, 1)
        lec(m_inversion, 'Cleft Sentences – It is... / What...', 20, 2)
        lec(m_inversion, 'Emphatic Do/Did', 14, 3)
        doc(m_inversion, 'Inversion & Cleft Sentences PDF', 1)
        exam(m_inversion, 'امتحان Advanced Structures', ADVANCED_GRAMMAR_Q, time_limit=35)

        m_style = module(c, 'Academic & Professional Style', order=2)

        m_academic = module(c, 'Academic Writing Style', order=1, parent=m_style)
        lec(m_academic, 'Formal vs Informal Register', 22, 1)
        lec(m_academic, 'Hedging Language – cautious statements', 18, 2)
        lec(m_academic, 'Nominalization – turning verbs to nouns', 16, 3)
        doc(m_academic, 'Academic Writing Phrase Bank PDF', 1)
        quiz(m_academic, 'اختبار Academic Style', [
            {'text': '"It could be argued that..." is an example of hedging.', 'type': 'TRUE_FALSE', 'choices': [
                ('True', True), ('False', False)]},
            {'text': 'Nominalization of "decide" is:', 'type': 'CHOICES', 'choices': [
                ('decided', False), ('decisive', False), ('decision', True), ('decisively', False)]},
            {'text': 'Academic writing avoids contractions.', 'type': 'TRUE_FALSE', 'choices': [
                ('True', True), ('False', False)]},
        ], time_limit=15)

        m_vocab_adv = module(c, 'Advanced Vocabulary & Idioms', order=2, parent=m_style)
        lec(m_vocab_adv, 'Academic Word List (AWL) – Top 100 Words', 30, 1)
        lec(m_vocab_adv, 'Idioms & Figurative Language', 25, 2)
        lec(m_vocab_adv, 'Connotation – Positive vs Negative', 18, 3)
        doc(m_vocab_adv, 'Academic Word List PDF', 1)
        doc(m_vocab_adv, 'Common Idioms & Their Meanings PDF', 2)
        quiz(m_vocab_adv, 'اختبار Advanced Vocabulary', [
            {'text': '"Ubiquitous" means:', 'type': 'CHOICES', 'choices': [
                ('rare', False), ('present everywhere', True), ('beautiful', False), ('dangerous', False)]},
            {'text': '"Break a leg" literally means to injure your leg.', 'type': 'TRUE_FALSE', 'choices': [
                ('True', False), ('False', True)]},
            {'text': 'The word "notorious" has a _____ connotation.', 'type': 'CHOICES', 'choices': [
                ('positive', False), ('neutral', False), ('negative', True), ('formal', False)]},
        ], time_limit=15)

        self.stdout.write(f'   Modules: {CourseModule.objects.filter(course=c).count()} | Lectures: {Lecture.objects.filter(module__course=c).count()}')

    def _print_summary(self):
        from courses.models import Course, CourseModule, Lecture, Document, Assessment, Question
        self.stdout.write('\n' + '─' * 50)
        self.stdout.write(f'  Courses:     {Course.objects.count()}')
        self.stdout.write(f'  Modules:     {CourseModule.objects.count()} total ({CourseModule.objects.filter(parent=None).count()} top-level)')
        self.stdout.write(f'  Lectures:    {Lecture.objects.count()}')
        self.stdout.write(f'  Documents:   {Document.objects.count()}')
        self.stdout.write(f'  Assessments: {Assessment.objects.count()}')
        self.stdout.write(f'  Questions:   {Question.objects.count()}')
        self.stdout.write('─' * 50)


# Seed data is written with the legacy structure columns; convert it into the
# content library (placements, assessment-question links, canonical question types).
_seed_handle = Command.handle


def _handle_and_sync(self, *args, **kwargs):
    result = _seed_handle(self, *args, **kwargs)
    from courses.legacy_sync import sync_from_legacy
    sync_from_legacy()
    return result


Command.handle = _handle_and_sync
