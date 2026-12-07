"""GET  /api/notifications/                 the signed-in user's notifications (paged on request) + unread_count
POST /api/notifications/<id>/read/        mark one read
POST /api/notifications/read-all/         mark all read"""
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from project.pagination import OptionalPagination

from core.feature_entitlements import enabled_features

from .models import Notification

# A kind whose producer module is switched off is not shown (and not counted) while it is off.
KIND_MODULE = {Notification.KIND_NOTE_SHARED: 'student_notes'}


def visible(user):
    qs = Notification.objects.filter(user=user)
    on = enabled_features()
    off = [kind for kind, module in KIND_MODULE.items() if module not in on]
    return qs.exclude(kind__in=off) if off else qs


def payload(n):
    return {'id': n.id, 'kind': n.kind, 'title': n.title, 'body': n.body, 'link': n.link,
            'created_at': n.created_at, 'read': n.read_at is not None}


class NotificationListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        qs = visible(request.user)
        unread = qs.filter(read_at__isnull=True).count()
        if request.query_params.get('unread') == '1':
            qs = qs.filter(read_at__isnull=True)
        paginator = OptionalPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        if page is None:
            return Response({'unread_count': unread, 'results': [payload(n) for n in qs[:50]]})
        response = paginator.get_paginated_response([payload(n) for n in page])
        response.data['unread_count'] = unread
        return response


class NotificationReadView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        n = get_object_or_404(visible(request.user), pk=pk)  # another user's id: 404
        if n.read_at is None:
            n.read_at = timezone.now()
            n.save(update_fields=['read_at'])
        return Response(payload(n))


class NotificationReadAllView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        marked = visible(request.user).filter(read_at__isnull=True).update(read_at=timezone.now())
        return Response({'marked': marked, 'unread_count': 0})
