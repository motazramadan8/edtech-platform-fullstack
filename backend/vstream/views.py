"""Placeholder gate (PR-V1): the webhook route exists so the module row and the 404-while-OFF contract can be tested.
The real handler arrives in PR-V3. The feature check runs first, so OFF answers 404 even to a stray unsigned POST."""
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from core.feature_entitlements import requires_feature

from . import factory


class WebhookView(APIView):
    authentication_classes = []
    permission_classes = [requires_feature('vstream_video'), AllowAny]

    def post(self, request):
        if factory.get_client() is None:
            return Response({'code': 'not_configured', 'detail': 'VStream is not configured on this platform.'},
                            status=status.HTTP_503_SERVICE_UNAVAILABLE)
        return Response({'code': 'not_implemented'}, status=status.HTTP_404_NOT_FOUND)
