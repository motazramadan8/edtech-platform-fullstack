from django.utils import timezone
from rest_framework.views import APIView
from rest_framework.viewsets import ReadOnlyModelViewSet
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, IsAdminUser
from rest_framework import status
from .models import BehaviorSession, BehaviorEvent
from .serializers import BehaviorSessionSerializer, BehaviorEventSerializer, BehaviorEventBatchSerializer


class TrackEventView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        raw_session_id = request.data.get("session_id", "")
        events_raw = request.data.get("events", [])

        serializer = BehaviorEventBatchSerializer(data={"events": events_raw})
        serializer.is_valid(raise_exception=True)
        events_data = serializer.validated_data["events"]

        session, _ = BehaviorSession.objects.get_or_create(
            session_id=raw_session_id,
            defaults={
                "user": request.user,
                "user_agent": request.META.get("HTTP_USER_AGENT", ""),
                "ip_address": request.META.get("REMOTE_ADDR"),
            }
        )

        created = []
        for ev in events_data:
            idle_duration = ev.get("metadata", {}).get("idle_duration", 0)
            if ev["event_type"] == "idle_end" and idle_duration:
                session.total_idle_seconds += int(idle_duration)
            if ev["event_type"] == "page_view":
                session.page_views += 1
            if ev["event_type"] == "session_end":
                session.ended_at = timezone.now()

            created.append(BehaviorEvent(
                session=session,
                user=request.user,
                session_key=raw_session_id,
                event_type=ev["event_type"],
                page=ev.get("page", ""),
                metadata=ev.get("metadata", {}),
                timestamp=ev["timestamp"],
            ))

        BehaviorEvent.objects.bulk_create(created)
        session.save()

        return Response({"received": len(created)}, status=status.HTTP_201_CREATED)


class BehaviorSessionViewSet(ReadOnlyModelViewSet):
    permission_classes = [IsAdminUser]
    serializer_class = BehaviorSessionSerializer

    def get_queryset(self):
        qs = BehaviorSession.objects.select_related("user").all()
        user = self.request.query_params.get("user")
        if user:
            qs = qs.filter(user_id=user)
        return qs


class BehaviorEventViewSet(ReadOnlyModelViewSet):
    permission_classes = [IsAdminUser]
    serializer_class = BehaviorEventSerializer

    def get_queryset(self):
        qs = BehaviorEvent.objects.all()
        user = self.request.query_params.get("user")
        event_type = self.request.query_params.get("event_type")
        session = self.request.query_params.get("session")
        if user:
            qs = qs.filter(user_id=user)
        if event_type:
            qs = qs.filter(event_type=event_type)
        if session:
            qs = qs.filter(session_key=session)
        return qs
