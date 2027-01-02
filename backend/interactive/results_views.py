"""The "Interactive questions" results category (separate from exams; never added to any exam total)."""
from django.contrib.auth import get_user_model
from django.shortcuts import get_object_or_404
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.erasure import not_erased
from core.feature_entitlements import requires_feature

from .permissions import CanViewResults
from .results import results_for_user


class _IsStudent(BasePermission):
    def has_permission(self, request, view):
        u = request.user
        return bool(u and u.is_authenticated and u.user_type == 'STUDENT' and not u.is_staff)


class MyInteractiveResultsView(APIView):
    """GET /api/interactive/me/results/: the student's own attempts; verdicts only, no correct answers."""

    def get_permissions(self):
        return [requires_feature('interactive_questions')(), _IsStudent()]

    def get(self, request):
        return Response(results_for_user(request.user))


class StudentInteractiveResultsView(APIView):
    """GET /api/dashboard/interactive/students/<user_id>/results/: every attempt with the answer given."""

    def get_permissions(self):
        return [requires_feature('interactive_questions')(), CanViewResults()]

    def get(self, request, user_id):
        user = get_object_or_404(get_user_model(), not_erased(), pk=user_id, user_type='STUDENT')
        return Response(results_for_user(user, staff_view=True))
