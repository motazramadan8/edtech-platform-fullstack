from rest_framework import serializers
from .models import BehaviorSession, BehaviorEvent


class BehaviorEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = BehaviorEvent
        fields = ["id", "session_key", "user", "event_type", "page", "metadata", "timestamp"]
        read_only_fields = ["user"]


class BehaviorEventInSerializer(serializers.Serializer):
    event_type = serializers.ChoiceField(choices=[c for c, _ in BehaviorEvent.EVENT_TYPES])
    page = serializers.CharField(max_length=500, default="", allow_blank=True)
    metadata = serializers.DictField(default=dict)
    timestamp = serializers.DateTimeField()
    event_id = serializers.UUIDField(required=False, allow_null=True, default=None)

    def validate_metadata(self, value):
        import json
        if len(json.dumps(value, default=str)) > 2000:
            raise serializers.ValidationError("metadata too large")
        return value


class BehaviorEventBatchSerializer(serializers.Serializer):
    events = BehaviorEventInSerializer(many=True)


class BehaviorSessionSerializer(serializers.ModelSerializer):
    user_phone = serializers.CharField(source="user.phone_number", read_only=True)

    class Meta:
        model = BehaviorSession
        fields = [
            "id", "user", "user_phone", "session_id",
            "started_at", "ended_at", "total_idle_seconds", "page_views"
        ]
        read_only_fields = ["user"]
