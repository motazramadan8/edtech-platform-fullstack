"""The text a student reads aloud. The AI service refuses one without a single letter or digit (422 "reference_text has
no words"), and the student could do nothing about it: such a text is refused when the question is saved, and a question
saved before that rule shows as "needs fixing" in the question bank (`speaking_check_texts` lists them too)."""

NO_WORDS = 'النص لازم يكون فيه كلمة واحدة على الأقل.'


def has_word(text):
    """The service's own rule (khatwa-ai api/assessments.py)."""
    return any(c.isalnum() for c in text or '')


def text_issues(question):
    """Like courses.question_types.question_issues, for the part only a SPEAKING question has."""
    if question.question_type != 'SPEAKING':
        return []
    config = getattr(question, 'speaking_config', None)
    return [] if config is None or has_word(config.reference_text) else [NO_WORDS]
