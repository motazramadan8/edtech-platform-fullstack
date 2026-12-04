from rest_framework.throttling import SimpleRateThrottle


class CheckpointAnswerThrottle(SimpleRateThrottle):
    """Answers per student (all checkpoints together). Rate: settings THROTTLE_CHECKPOINT_ANSWER (default 30/min)."""
    scope = 'checkpoint_answer'

    def get_cache_key(self, request, view):
        if not request.user.is_authenticated:
            return None
        return self.cache_format % {'scope': self.scope, 'ident': request.user.pk}
