"""SINGLE SOURCE OF TRUTH for question types.

Frontend mirrors: frontend/src/types/api.ts (QuestionType) and
dashboard/src/types/index.ts (Question["question_type"]). The public endpoint
GET /api/courses/question-types/ exposes this registry.

Legacy values (pre-2026-04 seed data / original UI) are mapped by
`normalize_question_type` and by data migration courses.0007.
"""
MCQ = 'MCQ'
MULTI_SELECT = 'MULTI_SELECT'
TRUE_FALSE = 'TRUE_FALSE'
SHORT_ANSWER = 'SHORT_ANSWER'
SPEAKING = 'SPEAKING'   # only while the signed feature `ai_speaking` is on (speaking/)

QUESTION_TYPE_CHOICES = [
    (MCQ, 'اختيار واحد'),
    (MULTI_SELECT, 'اختيار متعدد'),
    (TRUE_FALSE, 'صح أم خطأ'),
    (SHORT_ANSWER, 'إجابة قصيرة'),
    (SPEAKING, 'نطق (مراجعة بالذكاء الاصطناعي)'),
]

LEGACY_TYPE_MAP = {
    'CHOICES': MCQ,
    'MULTI_CHOICES': MULTI_SELECT,
    'REWRITE': SHORT_ANSWER,
}

# type -> rules used by validation, grading and the UI
TYPE_RULES = {
    MCQ: {'auto_graded': True, 'uses_choices': True, 'max_selected': 1, 'min_choices': 2,
          'correct': 'exactly_one'},
    MULTI_SELECT: {'auto_graded': True, 'uses_choices': True, 'max_selected': None, 'min_choices': 2,
                   'correct': 'at_least_one'},
    TRUE_FALSE: {'auto_graded': True, 'uses_choices': True, 'max_selected': 1, 'min_choices': 2,
                 'correct': 'exactly_one'},
    SHORT_ANSWER: {'auto_graded': False, 'uses_choices': False, 'max_selected': 0, 'min_choices': 0,
                   'correct': 'none'},
    # Not auto-graded here: the reviewer service scores it later (a pending answer like an essay, then an AnswerReview).
    SPEAKING: {'auto_graded': False, 'uses_choices': False, 'max_selected': 0, 'min_choices': 0,
               'correct': 'none', 'ai_reviewed': True},
}


def speaking_enabled():
    from core.feature_entitlements import is_feature_enabled
    return is_feature_enabled('ai_speaking')


def offered_types():
    """The question types a client may use: SPEAKING only while its feature is ON."""
    on = speaking_enabled()
    return [(v, label) for v, label in QUESTION_TYPE_CHOICES if v != SPEAKING or on]


def normalize_question_type(value: str) -> str:
    return LEGACY_TYPE_MAP.get(value, value)


def question_issues(question_type, choices):
    """Return a list of human-readable configuration problems (empty = valid).

    `choices` is an iterable of objects/dicts with `is_correct` (a dict without it counts as not correct;
    callers resolve an omitted value first, see BankQuestionSerializer._effective_choices).
    """
    rules = TYPE_RULES.get(question_type)
    if rules is None:
        return [f'Unsupported question type: {question_type}']
    choices = list(choices)
    correct = sum(1 for c in choices if (c.get('is_correct', False) if isinstance(c, dict) else c.is_correct))
    issues = []
    if rules['uses_choices']:
        if len(choices) < rules['min_choices']:
            issues.append(f'Needs at least {rules["min_choices"]} choices.')
        if rules['correct'] == 'exactly_one' and correct != 1:
            issues.append('Needs exactly one correct choice.')
        if rules['correct'] == 'at_least_one' and correct < 1:
            issues.append('Needs at least one correct choice.')
    elif choices:
        issues.append('This question type must not have choices.')
    return issues
