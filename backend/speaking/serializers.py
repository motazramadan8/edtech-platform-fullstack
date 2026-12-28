"""SpeakingConfig as the question bank sees it (nested in the bank question as `speaking`)."""
from rest_framework import serializers

from . import locales
from .models import CRITERIA, SpeakingConfig
from .text import NO_WORDS, has_word


class SpeakingConfigSerializer(serializers.ModelSerializer):
    criteria_points = serializers.DictField(child=serializers.DecimalField(max_digits=6, decimal_places=2,
                                                                           min_value=0))
    seconds_per_attempt = serializers.SerializerMethodField()   # "≈ N seconds per attempt" in the editor
    language_name = serializers.SerializerMethodField()   # the language in its own name ("Français")

    class Meta:
        model = SpeakingConfig
        fields = ('reference_text', 'language', 'max_recording_seconds', 'max_attempts', 'criteria_points',
                  'seconds_per_attempt', 'language_name')
        extra_kwargs = {'reference_text': {'max_length': 2000}}

    def get_seconds_per_attempt(self, obj):
        return obj.max_recording_seconds

    def get_language_name(self, obj):
        return locales.name_of(obj.language)

    def validate_language(self, value):
        # The question's own language stays valid when the list no longer has it (the service is down and only the
        # built-in set is known, or it dropped the language): otherwise no other change to the question could be saved.
        cfg = getattr(getattr(self.parent, 'instance', None), 'speaking_config', None)
        if cfg is not None and value == cfg.language:
            return value
        code = locales.canonical(value)
        if code is None:   # not on the service's list (GET /v1/locales), or its built-in fallback while it is down
            raise serializers.ValidationError('لغة السؤال غير مدعومة.')
        return code

    def validate_criteria_points(self, value):
        unknown = set(value) - set(CRITERIA)
        if unknown:
            raise serializers.ValidationError('معايير غير معروفة: ' + '، '.join(sorted(unknown)))
        full = {name: str(value.get(name, 0)) for name in CRITERIA}
        if sum(float(v) for v in full.values()) <= 0:
            raise serializers.ValidationError('يجب أن يكون مجموع درجات المعايير أكبر من صفر.')
        return full

    def validate_reference_text(self, value):
        if not value.strip():
            raise serializers.ValidationError('النص مطلوب.')
        if not has_word(value):
            raise serializers.ValidationError(NO_WORDS)
        return value.strip()
