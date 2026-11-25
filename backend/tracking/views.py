from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.viewsets import ReadOnlyModelViewSet

from accounts.throttling import TrackingThrottle
from core.permissions import StaffPermission
from .models import BehaviorEvent, BehaviorSession
from .serializers import BehaviorEventBatchSerializer, BehaviorEventSerializer, BehaviorSessionSerializer

MAX_EVENTS_PER_BATCH = 200


class ProtectionStatusView(APIView):
    """GET → whether the signed-in user is currently blocked by a server-side detection."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from . import protection
        if not protection.enabled():
            return Response({'enabled': False, 'download_tool': False})
        detected_at = protection.active_download_block(request.user)
        return Response({
            'enabled': True,
            'download_tool': detected_at is not None,
            'detected_at': detected_at,
            'retry_after': protection.BLOCK_SECONDS,
        })


class TrackEventView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [TrackingThrottle]

    def post(self, request):
        from django.conf import settings
        if not settings.CLIENT['FEATURES']['BEHAVIOR_TRACKING']:
            return Response({'received': 0}, status=status.HTTP_202_ACCEPTED)
        session_id = str(request.data.get('session_id', ''))[:64]
        events_raw = request.data.get('events', [])
        if not session_id or not isinstance(events_raw, list) or len(events_raw) > MAX_EVENTS_PER_BATCH:
            return Response({'detail': 'invalid batch'}, status=status.HTTP_400_BAD_REQUEST)
        serializer = BehaviorEventBatchSerializer(data={'events': events_raw})
        serializer.is_valid(raise_exception=True)

        session, created = BehaviorSession.objects.get_or_create(
            session_id=session_id,
            defaults={'user': request.user, 'user_agent': request.META.get('HTTP_USER_AGENT', '')[:500],
                      'ip_address': request.META.get('REMOTE_ADDR')},
        )
        if session.user_id != request.user.pk:
            # A client cannot write into another user's session.
            return Response({'detail': 'invalid session'}, status=status.HTTP_400_BAD_REQUEST)

        created_events = []
        for ev in serializer.validated_data['events']:
            if ev['event_type'] == 'idle_end':
                idle = ev.get('metadata', {}).get('idle_duration', 0)
                if isinstance(idle, (int, float)) and 0 < idle < 86400:
                    session.total_idle_seconds += int(idle)
            elif ev['event_type'] == 'page_view':
                session.page_views += 1
            elif ev['event_type'] == 'session_end':
                session.ended_at = timezone.now()
            created_events.append(BehaviorEvent(
                session=session, user=request.user, session_key=session_id, event_type=ev['event_type'],
                page=ev.get('page', ''), metadata=ev.get('metadata', {}), timestamp=ev['timestamp'],
            ))
        BehaviorEvent.objects.bulk_create(created_events)
        session.save()
        return Response({'received': len(created_events)}, status=status.HTTP_201_CREATED)


class BehaviorSessionViewSet(ReadOnlyModelViewSet):
    permission_classes = [StaffPermission]
    serializer_class = BehaviorSessionSerializer

    def get_queryset(self):
        qs = BehaviorSession.objects.select_related('user')
        user = self.request.query_params.get('user')
        return qs.filter(user_id=user) if user else qs


class BehaviorEventViewSet(ReadOnlyModelViewSet):
    permission_classes = [StaffPermission]
    serializer_class = BehaviorEventSerializer

    def get_queryset(self):
        qs = BehaviorEvent.objects.all()
        p = self.request.query_params
        if p.get('user'):
            qs = qs.filter(user_id=p['user'])
        if p.get('event_type'):
            qs = qs.filter(event_type=p['event_type'])
        if p.get('session'):
            qs = qs.filter(session_key=p['session'])
        return qs
