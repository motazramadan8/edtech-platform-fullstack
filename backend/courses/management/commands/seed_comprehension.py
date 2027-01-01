"""
Seeds a dedicated Reading Comprehension exam course with:
- 25-question exams per passage
- Generated PNG images (reading passages rendered as images)
- All question types including image-based questions

Usage:
    python manage.py seed_comprehension
    python manage.py seed_comprehension --flush  # removes old comprehension courses first
"""

import os
import textwrap
from io import BytesIO
from django.core.management.base import BaseCommand
from django.core.files.base import ContentFile
from courses.models import Course, CourseModule, Lecture, Document, Assessment, Question, QuestionChoice
from settings_app.models import EducationSystem, EnglishLevel

try:
    from PIL import Image, ImageDraw, ImageFont
    PIL_AVAILABLE = True
except ImportError:
    PIL_AVAILABLE = False


# ── Image generation ──────────────────────────────────────────────────────────

BG_COLORS = {
    'passage': '#F0F4F8',
    'header':  '#194E6B',   # atlantic
    'text':    '#1A2B3C',
    'subtext': '#4A6080',
    'border':  '#D0DCE8',
}

DARK_BG_COLORS = {
    'passage': '#0D1B2A',
    'header':  '#194E6B',
    'text':    '#E8F0F8',
    'subtext': '#7A9EB8',
    'border':  '#2A4060',
}


def make_passage_image(title: str, passage: str, width: int = 900) -> bytes:
    """Render a reading passage as a PNG image and return bytes."""
    if not PIL_AVAILABLE:
        # Fallback: 1×1 white pixel
        img = Image.new('RGB', (1, 1), (255, 255, 255))
        buf = BytesIO()
        img.save(buf, format='PNG')
        return buf.getvalue()

    padding = 40
    font_size_title = 22
    font_size_body = 16
    line_spacing = 6

    # Try to load a system font, fall back to default
    try:
        font_title = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', font_size_title)
        font_body = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', font_size_body)
    except Exception:
        font_title = ImageFont.load_default()
        font_body = ImageFont.load_default()

    # Wrap passage text
    chars_per_line = (width - 2 * padding) // (font_size_body // 2 + 1)
    lines = []
    for para in passage.split('\n'):
        if para.strip():
            wrapped = textwrap.wrap(para.strip(), width=chars_per_line)
            lines.extend(wrapped)
            lines.append('')   # blank line between paragraphs

    # Measure heights
    dummy = Image.new('RGB', (width, 10))
    draw = ImageDraw.Draw(dummy)

    def line_h(font):
        bbox = draw.textbbox((0, 0), 'Ag', font=font)
        return bbox[3] - bbox[1]

    title_h = line_h(font_title) + 16
    body_line_h = line_h(font_body) + line_spacing
    total_h = padding + 60 + title_h + len(lines) * body_line_h + padding

    # Draw
    img = Image.new('RGB', (width, total_h), color=BG_COLORS['passage'])
    draw = ImageDraw.Draw(img)

    # Header bar
    draw.rectangle([(0, 0), (width, 56)], fill=BG_COLORS['header'])
    draw.text((padding, 16), 'Reading Comprehension', fill='#F2F2F2', font=font_title)

    # Title
    y = 68
    draw.text((padding, y), title, fill=BG_COLORS['text'], font=font_title)
    y += title_h

    # Divider
    draw.rectangle([(padding, y), (width - padding, y + 2)], fill=BG_COLORS['border'])
    y += 12

    # Body text
    for line in lines:
        color = BG_COLORS['text'] if line.strip() else BG_COLORS['subtext']
        draw.text((padding, y), line, fill=color, font=font_body)
        y += body_line_h

    # Bottom border
    draw.rectangle([(0, total_h - 4), (width, total_h)], fill=BG_COLORS['header'])

    buf = BytesIO()
    img.save(buf, format='PNG', optimize=True)
    return buf.getvalue()


# ── Passage content ───────────────────────────────────────────────────────────

PASSAGE_TECHNOLOGY = """The Impact of Artificial Intelligence on Modern Education

Artificial intelligence (AI) is rapidly transforming the way students learn and teachers instruct. \
From personalized learning platforms that adapt to individual student needs to automated grading \
systems that free up teachers' time, AI is reshaping educational experiences at every level.

One of the most significant advantages of AI in education is its ability to provide instant, \
personalized feedback. Traditional classrooms struggle to address the diverse learning speeds \
of students. AI-powered tools can identify areas where a student is struggling and offer \
additional practice materials tailored to their specific weaknesses.

However, critics argue that over-reliance on technology may reduce the development of critical \
thinking and social skills. They suggest that human interaction — the empathy, creativity, and \
mentorship that teachers provide — cannot be replicated by machines. Moreover, not all students \
have equal access to technology, raising concerns about a growing digital divide.

Despite these challenges, most educators agree that AI, when used responsibly, can complement \
traditional teaching methods. The key lies in finding the right balance between technological \
efficiency and human connection."""

PASSAGE_ENVIRONMENT = """Climate Change and Its Effects on Global Ecosystems

Climate change represents one of the most pressing challenges facing humanity today. \
Rising global temperatures, caused primarily by the burning of fossil fuels and deforestation, \
are having profound and far-reaching effects on ecosystems worldwide.

Coral reefs, often described as the rainforests of the sea, are among the most vulnerable \
ecosystems. When ocean temperatures rise even slightly above normal levels, corals expel the \
algae living in their tissues, causing them to turn completely white — a process known as bleaching. \
If bleaching is prolonged, the coral dies, destroying the habitat of thousands of marine species.

In polar regions, the melting of ice caps is accelerating at an alarming rate. This not only \
threatens species like polar bears and penguins but also contributes to rising sea levels that \
endanger low-lying coastal communities around the world.

Scientists emphasize that immediate action is necessary. Transitioning to renewable energy \
sources, protecting forests, and adopting sustainable agricultural practices are among the \
most effective strategies for mitigating the worst effects of climate change."""

PASSAGE_HEALTH = """The Importance of Sleep for Academic Performance

Sleep is often underestimated as a factor in academic success. While many students sacrifice \
sleep to study longer, research consistently shows that adequate sleep is essential for \
memory consolidation, cognitive function, and emotional regulation.

During sleep, the brain processes and stores information learned during the day. This process, \
known as memory consolidation, is critical for long-term retention of academic content. \
Students who sleep 7–9 hours per night perform significantly better on tests and demonstrate \
higher creativity and problem-solving ability than their sleep-deprived peers.

Furthermore, chronic sleep deprivation has been linked to increased levels of the stress \
hormone cortisol, which impairs concentration and decision-making. Students who regularly \
sleep fewer than six hours report higher rates of anxiety and depression, which further \
hinder academic performance.

Experts recommend establishing a consistent sleep schedule, avoiding screens at least one \
hour before bedtime, and creating a comfortable sleep environment. Rather than viewing sleep \
as unproductive time, students should recognize it as an active investment in their \
academic and overall wellbeing."""


# ── Question builders ──────────────────────────────────────────────────────────

def q(text, qtype, choices=None, max_sel=None, img_bytes=None, img_name=None):
    return {
        'text': text,
        'type': qtype,
        'choices': choices or [],
        'max_selections': max_sel,
        'img_bytes': img_bytes,
        'img_name': img_name,
    }


def mc(text, options, correct_idx):
    """Single-correct multiple choice helper."""
    choices = [(opt, i == correct_idx) for i, opt in enumerate(options)]
    return q(text, 'MCQ', choices)


def tf(text, is_true: bool):
    return q(text, 'TRUE_FALSE', [('True', is_true), ('False', not is_true)])


def rw(text):
    return q(text, 'SHORT_ANSWER')


def multi(text, options, correct_indices, max_sel=None):
    choices = [(opt, i in correct_indices) for i, opt in enumerate(options)]
    return q(text, 'MULTI_SELECT', choices, max_sel=max_sel or len(correct_indices))


# ── Questions for Technology passage ─────────────────────────────────────────

def tech_questions(img_bytes, img_name):
    return [
        q('Read the passage above carefully, then answer the questions below.',
          'MCQ',
          [('I will read it', True), ('Skip', False)],
          img_bytes=img_bytes, img_name=img_name),

        mc('What is the main topic of the passage?',
           ['The history of computers', 'How AI is changing education',
            'Social media in schools', 'The future of teachers'], 1),

        tf('AI-powered tools can identify areas where a student is struggling.', True),

        mc('According to the passage, what is one advantage of AI in education?',
           ['It replaces all teachers', 'It provides instant personalized feedback',
            'It eliminates homework', 'It reduces school hours'], 1),

        tf('Critics believe AI can fully replicate human empathy and creativity.', False),

        mc('What does the word "tailored" (paragraph 2) most likely mean?',
           ['Expensive', 'Customized to specific needs', 'Difficult', 'Boring'], 1),

        multi('Which TWO concerns about AI in education are mentioned in the passage?',
              ['AI is too expensive', 'Reduced critical thinking skills',
               'Digital divide between students', 'Teachers losing jobs permanently',
               'AI cannot grade essays'], [1, 2], max_sel=2),

        mc('What do most educators agree on, according to the passage?',
           ['AI should replace teachers completely', 'AI should be banned from schools',
            'AI can complement traditional teaching when used responsibly',
            'Students should not use technology'], 2),

        tf('The passage suggests that all students have equal access to AI technology.', False),

        rw('Find a word in paragraph 3 that means "depending too much on something".'),

        mc('The phrase "digital divide" (paragraph 3) refers to:',
           ['A gap in mathematical skills', 'Unequal access to technology',
            'A type of computer program', 'The difference between online and offline learning'], 1),

        rw('In your own words, explain why the author says sleep and AI are both important for learning.'),

        mc('What is the author\'s overall attitude toward AI in education?',
           ['Strongly against it', 'Completely neutral', 'Cautiously optimistic', 'Enthusiastically supportive'], 2),

        tf('The passage states that AI can only benefit advanced students.', False),

        multi('Select THREE benefits of AI mentioned or implied in the passage:',
              ['Personalized learning', 'Automated grading', 'Replacing human teachers',
               'Instant feedback', 'Reducing school buildings'], [0, 1, 3], max_sel=3),

        mc('Which paragraph discusses the potential drawbacks of AI in education?',
           ['Paragraph 1', 'Paragraph 2', 'Paragraph 3', 'Paragraph 4'], 2),

        rw('Summarize the main argument of the final paragraph in one sentence.'),

        mc('What does "complement" mean in the final paragraph?',
           ['Replace', 'Compete with', 'Work well alongside', 'Criticize'], 2),

        tf('The author concludes that technology and human connection can coexist in education.', True),

        mc('Which title best represents the main idea of the passage?',
           ['Why Students Hate AI', 'AI: A Complete Solution to Education Problems',
            'Balancing AI and Human Elements in Modern Education',
            'How to Program Educational AI Software'], 2),

        rw('What does the phrase "the right balance" suggest about the author\'s view on AI in education?'),

        multi('Which of the following statements are FACTS (not opinions) from the passage? (choose all)',
              ['AI is transforming education', 'Critics argue social skills are reduced',
               'AI provides instant feedback', 'All educators agree AI is perfect'], [0, 1, 2], max_sel=3),

        mc('The passage is best described as:',
           ['A personal narrative', 'An analytical essay', 'A fictional story', 'A scientific report'], 1),

        tf('The passage presents only one perspective on AI in education.', False),

        rw('Do you agree that AI should be used in Egyptian secondary schools? Give TWO reasons from the passage.'),
    ]


# ── Questions for Environment passage ─────────────────────────────────────────

def env_questions(img_bytes, img_name):
    return [
        q('Read the passage about climate change carefully.',
          'MCQ',
          [('Ready to answer', True), ('Not ready', False)],
          img_bytes=img_bytes, img_name=img_name),

        mc('What is the primary cause of rising global temperatures according to the passage?',
           ['Volcanic eruptions', 'Burning fossil fuels and deforestation',
            'Changes in ocean currents', 'Solar flares'], 1),

        tf('Coral bleaching occurs when ocean temperatures rise above normal levels.', True),

        mc('What happens to corals during bleaching?',
           ['They grow faster', 'They expel algae and turn white',
            'They sink deeper into the ocean', 'They absorb more sunlight'], 1),

        rw('Explain in your own words what "bleaching" means for coral reefs.'),

        tf('The passage compares coral reefs to tropical rainforests.', True),

        mc('Which two regions are described as most vulnerable to climate change effects in the passage?',
           ['Deserts and mountains', 'Coral reefs and polar regions',
            'Grasslands and rivers', 'Cities and farmlands'], 1),

        multi('Which THREE effects of ice cap melting are mentioned or implied?',
              ['Threats to polar bears', 'Rising sea levels', 'Stronger hurricanes',
               'Dangers to coastal communities', 'More volcanic activity'], [0, 1, 3], max_sel=3),

        mc('What does "mitigating" (final paragraph) most likely mean?',
           ['Worsening', 'Ignoring', 'Reducing the severity of', 'Celebrating'], 2),

        tf('Scientists in the passage believe that immediate action on climate change is unnecessary.', False),

        rw('List TWO strategies mentioned in the passage for addressing climate change.'),

        mc('The word "pressing" in the first paragraph means:',
           ['Beautiful', 'Urgent and important', 'Historical', 'Simple'], 1),

        multi('Select all correct statements about coral reefs from the passage:',
              ['They are called rainforests of the sea', 'They are unaffected by temperature changes',
               'They house thousands of marine species', 'They can recover instantly from bleaching'], [0, 2], max_sel=2),

        mc('What is the author\'s main purpose in writing this passage?',
           ['To entertain readers with ocean stories', 'To inform readers about climate change impacts',
            'To promote tourism to coral reefs', 'To explain the history of fossil fuels'], 1),

        tf('The passage suggests that renewable energy is part of the solution to climate change.', True),

        rw('Why does the author describe the effects of climate change as "far-reaching"?'),

        mc('Which organizational structure does the passage mainly use?',
           ['Chronological order', 'Problem and effects with possible solutions',
            'Compare and contrast only', 'Question and answer format'], 1),

        tf('The passage claims that low-lying coastal communities are at risk from rising sea levels.', True),

        multi('Which strategies for fighting climate change are mentioned? (choose all that apply)',
              ['Renewable energy', 'Protecting forests', 'Building more factories',
               'Sustainable agriculture', 'Expanding coal mining'], [0, 1, 3], max_sel=3),

        mc('The phrase "at an alarming rate" suggests the melting of ice caps is:',
           ['Slowing down', 'Happening dangerously fast', 'Normal and expected', 'Being stopped'], 1),

        rw('Do you think climate change affects Egypt? Give ONE example from your knowledge.'),

        mc('Based on the passage, what would happen if coral bleaching is prolonged?',
           ['Corals become stronger', 'Marine species gain new habitats',
            'The coral dies and destroys marine habitats', 'Ocean temperatures decrease'], 2),

        tf('The author believes human activity is the main driver of climate change described in the passage.', True),

        rw('Summarize the entire passage in 2–3 sentences using your own words.'),

        mc('Which is the best synonym for "vulnerable" as used in paragraph 2?',
           ['Strong', 'Easily harmed', 'Colorful', 'Endangered only'], 1),
    ]


# ── Questions for Health/Sleep passage ───────────────────────────────────────

def health_questions(img_bytes, img_name):
    return [
        q('Study the passage about sleep and academic performance.',
          'MCQ',
          [('I have read it', True), ('I need more time', False)],
          img_bytes=img_bytes, img_name=img_name),

        mc('What is the main argument of the passage?',
           ['Students should study more at night', 'Sleep is essential for academic success',
            'Screens help students sleep better', 'Stress improves memory'], 1),

        tf('Memory consolidation happens while we are awake and studying.', False),

        mc('According to the passage, how many hours of sleep do students need per night?',
           ['4–5 hours', '6–7 hours', '7–9 hours', '10–12 hours'], 2),

        rw('Explain the term "memory consolidation" as used in the passage.'),

        tf('Students who sleep 7–9 hours show higher creativity than sleep-deprived peers.', True),

        mc('What hormone is associated with chronic sleep deprivation, according to the passage?',
           ['Melatonin', 'Cortisol', 'Adrenaline', 'Insulin'], 1),

        multi('Which TWO effects of chronic sleep deprivation are mentioned?',
              ['Better problem-solving', 'Increased anxiety', 'Higher depression rates',
               'Improved concentration', 'Stronger immune system'], [1, 2], max_sel=2),

        mc('What does the passage recommend for better sleep?',
           ['Taking naps during the day', 'Avoiding screens one hour before bedtime',
            'Drinking coffee before sleep', 'Sleeping in a brightly lit room'], 1),

        tf('The passage suggests that sleep is unproductive time that students should minimize.', False),

        rw('What does the phrase "active investment" in the final paragraph suggest about sleep?'),

        mc('The word "impairs" in paragraph 3 most likely means:',
           ['Improves', 'Has no effect on', 'Damages or weakens', 'Completely eliminates'], 2),

        multi('Select all correct recommendations mentioned in the passage:',
              ['Consistent sleep schedule', 'Avoiding screens before bed',
               'Comfortable sleep environment', 'Studying through the night',
               'Exercising during sleep'], [0, 1, 2], max_sel=3),

        mc('How does the author describe students who sleep fewer than 6 hours?',
           ['More focused and energetic', 'Higher rates of anxiety and depression',
            'Better at problem-solving', 'More creative than well-rested students'], 1),

        tf('The passage implies that sleep and academic performance are directly related.', True),

        rw('Why do you think many students sacrifice sleep to study? Refer to the passage in your answer.'),

        mc('What is the main idea of paragraph 2?',
           ['Cortisol helps students focus', 'Sleep processes and stores information',
            'Studying at night is effective', 'Memory loss is irreversible'], 1),

        multi('Which effects of adequate sleep are mentioned? (choose all)',
              ['Better test performance', 'Higher creativity', 'Improved problem-solving',
               'Reduced need for food', 'Better emotional regulation'], [0, 1, 2, 4], max_sel=4),

        mc('What does "consistent sleep schedule" mean?',
           ['Sleeping at different times each night', 'Going to sleep and waking at the same time daily',
            'Taking many short naps', 'Sleeping only on weekends'], 1),

        tf('According to the passage, screens before bedtime can negatively affect sleep.', True),

        rw('Give ONE counterargument a student might make against the advice in this passage.'),

        mc('The passage\'s tone can best be described as:',
           ['Humorous and entertaining', 'Informative and advisory', 'Critical and argumentative',
            'Fictional and imaginative'], 1),

        tf('The passage claims that all mental health issues are caused solely by lack of sleep.', False),

        mc('Which title best fits this passage?',
           ['Sweet Dreams: A Story About Sleeping', 'Why Sleep Matters More Than Extra Study Hours',
            'How to Cure Insomnia', 'The History of Sleep Research'], 1),

        rw('Write a short paragraph advising a friend who stays up late to study using ideas from this passage.'),
    ]


# ── Main command ──────────────────────────────────────────────────────────────

class Command(BaseCommand):
    help = 'Seed reading comprehension exams with passage images and 25 questions each'

    def add_arguments(self, parser):
        parser.add_argument('--flush', action='store_true',
                            help='Remove existing comprehension course before seeding')

    def handle(self, *args, **options):
        systems = {es.name_ar: es for es in EducationSystem.objects.all()}
        levels = {el.name_en: el for el in EnglishLevel.objects.all()}

        COURSE_TITLE = 'Reading Comprehension – قراءة وفهم المقروء'

        if options['flush']:
            deleted, _ = Course.objects.filter(title=COURSE_TITLE).delete()
            self.stdout.write(self.style.WARNING(f'Flushed comprehension course (deleted {deleted} records).'))

        if Course.objects.filter(title=COURSE_TITLE).exists():
            self.stdout.write('Comprehension course already exists. Use --flush to re-seed.')
            return

        course = Course.objects.create(
            title=COURSE_TITLE,
            description=(
                'كورس متخصص في القراءة والفهم يحتوي على نصوص أصيلة مع صور النص الكامل '
                'وأسئلة متنوعة (اختيار من متعدد، صح وخطأ، إعادة كتابة، اختيار متعدد متقدم). '
                'مثالي للتدريب على امتحانات الثانوية العامة.'
            ),
            is_for_all_systems=False,
            english_level=levels.get('Intermediate'),
            is_active=True, order=10,
        )
        course.education_systems.set([systems['ثانوي عام'], systems['أزهري']])
        self.stdout.write(self.style.SUCCESS(f'Created course: {course.title}'))

        passages = [
            {
                'title': 'AI in Education',
                'title_ar': 'الذكاء الاصطناعي في التعليم',
                'passage': PASSAGE_TECHNOLOGY,
                'questions_fn': tech_questions,
                'order': 1,
            },
            {
                'title': 'Climate Change',
                'title_ar': 'التغير المناخي وتأثيره على البيئة',
                'passage': PASSAGE_ENVIRONMENT,
                'questions_fn': env_questions,
                'order': 2,
            },
            {
                'title': 'Sleep & Academic Performance',
                'title_ar': 'النوم وأثره على التحصيل الدراسي',
                'passage': PASSAGE_HEALTH,
                'questions_fn': health_questions,
                'order': 3,
            },
        ]

        for p_data in passages:
            # Generate passage image
            self.stdout.write(f'  Generating image for: {p_data["title"]} ...')
            img_bytes = make_passage_image(p_data['title'], p_data['passage'])
            img_name = f'comprehension_{p_data["title"].lower().replace(" ", "_")}.png'

            # Top-level module for this passage
            top_mod = CourseModule.objects.create(
                course=course,
                title=p_data['title_ar'],
                description=p_data['title'],
                order=p_data['order'],
                is_active=True,
            )

            # Intro lecture sub-module
            intro_mod = CourseModule.objects.create(
                course=course, parent=top_mod,
                title='شرح النص وتحليله',
                order=1, is_active=True,
            )
            Lecture.objects.create(
                module=intro_mod,
                title=f'شرح نص: {p_data["title_ar"]}',
                description='شرح تفصيلي للنص مع تحليل الأفكار الرئيسية والمفردات الصعبة.',
                duration=30, order=1, is_active=True,
            )
            Lecture.objects.create(
                module=intro_mod,
                title='استراتيجيات الإجابة على أسئلة الفهم',
                duration=20, order=2, is_active=True,
            )
            Document.objects.create(
                module=intro_mod,
                title=f'النص الكامل مع الترجمة – {p_data["title_ar"]}',
                order=1, is_active=True,
            )

            # Exam sub-module
            exam_mod = CourseModule.objects.create(
                course=course, parent=top_mod,
                title='الامتحان التطبيقي',
                order=2, is_active=True,
            )

            assessment = Assessment.objects.create(
                module=exam_mod,
                title=f'امتحان الفهم: {p_data["title_ar"]}',
                description='اقرأ النص المعروض في السؤال الأول ثم أجب على جميع الأسئلة.',
                assessment_type='EXAM',
                time_limit=40,
                order=1, is_active=True,
            )

            questions = p_data['questions_fn'](img_bytes, img_name)
            for order, q_data in enumerate(questions, 1):
                question = Question.objects.create(
                    assessment=assessment,
                    text=q_data['text'],
                    question_type=q_data['type'],
                    order=order,
                    max_selections=q_data.get('max_selections'),
                )
                # Attach image if this question has one
                if q_data.get('img_bytes'):
                    question.image_alt = f'The reading passage "{p_data["title"]}" as a picture'
                    question.image.save(
                        q_data['img_name'],
                        ContentFile(q_data['img_bytes']),
                        save=True,
                    )
                # Create choices
                for c_order, (text, is_correct) in enumerate(q_data['choices'], 1):
                    QuestionChoice.objects.create(
                        question=question, text=text,
                        is_correct=is_correct, order=c_order,
                    )

            q_count = assessment.questions.count()
            self.stdout.write(self.style.SUCCESS(
                f'  [{p_data["title"]}] module + {q_count}-question exam created'
            ))

        self.stdout.write(self.style.SUCCESS('\n✓ Reading Comprehension course seeded.'))
        self.stdout.write(f'  Total questions: {Question.objects.filter(assessment__module__course=course).count()}')


# Seed data is written with the legacy structure columns; convert it into the
# content library (placements, assessment-question links, canonical question types).
_seed_handle = Command.handle


def _handle_and_sync(self, *args, **kwargs):
    result = _seed_handle(self, *args, **kwargs)
    from courses.legacy_sync import sync_from_legacy
    sync_from_legacy()
    return result


Command.handle = _handle_and_sync
