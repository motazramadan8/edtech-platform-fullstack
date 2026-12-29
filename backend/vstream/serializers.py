from rest_framework import serializers

from .models import VStreamVideo


class VStreamVideoSerializer(serializers.ModelSerializer):
    class Meta:
        model = VStreamVideo
        fields = ['uuid', 'title', 'status', 'pipeline_stage', 'progress', 'failed_reason', 'duration_seconds',
                  'size_bytes', 'thumbnail_url', 'drm_scheme', 'created_at', 'ready_at', 'last_event_at',
                  'last_synced_at']
        read_only_fields = fields
