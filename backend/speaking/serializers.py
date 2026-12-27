"""SpeakingConfig as the question bank sees it (nested in the bank question as `speaking`)."""
from rest_framework import serializers

from .models import CRITERIA, SpeakingConfig
from .text import NO_WORDS, has_word


class SpeakingConfigSerializer(serializers.ModelSerializer):
    criteria_points = serializers.DictField(child=serializers.DecimalField(max_digits=6, decimal_places=2,
                                                                           min_value=0))
    seconds_per_attempt = serializers.SerializerMethodField()   # "≈ N seconds per attempt" in the editor

    class Meta:
        model = SpeakingConfig
        fields = ('reference_text', 'language', 'max_recording_seconds', 'max_attempts', 'criteria_points',
                  'seconds_per_attempt')
        extra_kwargs = {'reference_text': {'max_length': 2000}}

    def get_seconds_per_attempt(self, obj):
        return obj.max_recording_seconds

    def validate_language(self, value):
        import re
        if not re.fullmatch(r'[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?', value):
            raise serializers.ValidationError('رمز اللغة غير صالح.')
        return value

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
